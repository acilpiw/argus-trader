// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title ArgusVault — on-chain risk vault for the Argus AI trading agent
/// @notice Holds the agent's funds on HSK Chain testnet and enforces hard risk
///         limits on every trade the agent makes through the HSKSwap router
///         (Uniswap V3 fork). The agent key can NEVER withdraw funds, change
///         limits, or trade anything outside the allowlist — only the owner can.
/// @dev Price discovery (HSKSwap QuoterV2) is an eth_call-only quoter: it
///      reverts by design, so it cannot be called on-chain. The vault therefore
///      enforces slippage via `minAmountOut` (computed off-chain from the
///      quoter) and enforces all other limits natively. Stop-loss exits are
///      decided off-chain by the agent and executed through this same guarded
///      path, so a compromised agent key can still only lose at most
///      maxTradeSize per trade, maxDailyVolume per day.
interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// @dev HSKSwap is a Uniswap V3 fork with a MODIFIED router: its
///      ExactInputSingleParams has NO `deadline` field (7 fields, verified
///      from a successful on-chain swap 0xde19fdcd... on HSK testnet and by
///      selector check: exactInputSingle((address,address,uint24,address,
///      uint256,uint256,uint160)) == 0x04e45aaf). The standard 8-field V3
///      encoding REVERTS on HSKSwap — do not "fix" this back to standard.
interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}

contract ArgusVault {
    // ---- Roles & allowlist (immutable after deploy) ----
    address public immutable owner;
    address public agent;
    address public immutable router; // HSKSwap SwapRouter02
    address public immutable whsk;   // Wrapped HSK (testnet)
    address public immutable usdt;   // USDT (testnet)

    // ---- Risk limits (owner-adjustable) ----
    uint256 public maxTradeSize;    // max tokenIn per single trade (18-dec units)
    uint256 public maxDailyTrades;  // max trades per UTC day
    uint256 public maxDailyVolume;  // max total tokenIn per UTC day (18-dec units)
    uint256 public maxSlippageBps;  // informational: agent must respect it in minAmountOut
    bool public paused;

    // ---- Accounting ----
    struct Position {
        uint256 amount;      // amount of token currently held as a position
        uint256 entryPrice;  // USDT per 1 unit of token, scaled 1e18 (0 = no position)
        uint256 openedAt;
    }
    mapping(address => Position) public positions;
    uint256 public totalTrades;
    uint256 public dayStart;        // start of current UTC day (unix / 1 days)
    uint256 public tradesToday;
    uint256 public volumeToday;     // in tokenIn units (18-dec)

    event Deposited(address indexed token, address indexed from, uint256 amount);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);
    event TradeExecuted(
        address indexed tokenIn,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        uint256 fee,
        address indexed agent
    );
    event LimitsUpdated(uint256 maxTradeSize, uint256 maxDailyTrades, uint256 maxDailyVolume, uint256 maxSlippageBps);
    event AgentUpdated(address indexed oldAgent, address indexed newAgent);
    event Paused(address indexed by, bool paused);

    error NotOwner();
    error NotAgent();
    error PausedVault();
    error TokenNotAllowlisted();
    error TradeTooLarge();
    error DailyTradeLimitReached();
    error DailyVolumeLimitReached();
    error ZeroAmount();
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }
    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        _;
    }

    constructor(
        address _owner,
        address _agent,
        address _router,
        address _whsk,
        address _usdt,
        uint256 _maxTradeSize,
        uint256 _maxDailyTrades,
        uint256 _maxDailyVolume,
        uint256 _maxSlippageBps
    ) {
        owner = _owner;
        agent = _agent;
        router = _router;
        whsk = _whsk;
        usdt = _usdt;
        maxTradeSize = _maxTradeSize;
        maxDailyTrades = _maxDailyTrades;
        maxDailyVolume = _maxDailyVolume;
        maxSlippageBps = _maxSlippageBps;
        dayStart = block.timestamp / 1 days;
    }

    // ---- Owner controls ----

    function setAgent(address _agent) external onlyOwner {
        emit AgentUpdated(agent, _agent);
        agent = _agent;
    }

    function setLimits(
        uint256 _maxTradeSize,
        uint256 _maxDailyTrades,
        uint256 _maxDailyVolume,
        uint256 _maxSlippageBps
    ) external onlyOwner {
        maxTradeSize = _maxTradeSize;
        maxDailyTrades = _maxDailyTrades;
        maxDailyVolume = _maxDailyVolume;
        maxSlippageBps = _maxSlippageBps;
        emit LimitsUpdated(_maxTradeSize, _maxDailyTrades, _maxDailyVolume, _maxSlippageBps);
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit Paused(msg.sender, _paused);
    }

    /// @notice Owner funds the vault. Agent can never deposit/withdraw.
    function deposit(address token, uint256 amount) external onlyOwner {
        if (!_isAllowlisted(token)) revert TokenNotAllowlisted();
        if (amount == 0) revert ZeroAmount();
        if (!IERC20(token).transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        emit Deposited(token, msg.sender, amount);
    }

    /// @notice Owner-only withdrawal. The agent key cannot move funds out, ever.
    function withdraw(address token, uint256 amount, address to) external onlyOwner {
        if (!_isAllowlisted(token)) revert TokenNotAllowlisted();
        if (amount == 0) revert ZeroAmount();
        if (!IERC20(token).transfer(to, amount)) revert TransferFailed();
        emit Withdrawn(token, to, amount);
    }

    // ---- Agent trading (guarded path) ----

    /// @notice Execute one swap through the allowlisted HSKSwap router.
    /// @param entryPrice USDT per 1 unit of tokenOut, scaled 1e18, as quoted
    ///        off-chain right before the trade (0 when closing a position).
    function executeSwap(
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 minAmountOut,
        uint24 fee,
        uint256 entryPrice
    ) external onlyAgent returns (uint256 amountOut) {
        if (paused) revert PausedVault();
        if (!_isAllowlisted(tokenIn) || !_isAllowlisted(tokenOut)) revert TokenNotAllowlisted();
        if (tokenIn == tokenOut) revert TokenNotAllowlisted();
        if (amountIn == 0 || minAmountOut == 0) revert ZeroAmount();
        if (amountIn > maxTradeSize) revert TradeTooLarge();

        _rollDayIfNeeded();
        if (tradesToday >= maxDailyTrades) revert DailyTradeLimitReached();
        if (volumeToday + amountIn > maxDailyVolume) revert DailyVolumeLimitReached();

        if (!IERC20(tokenIn).approve(router, amountIn)) revert TransferFailed();
        amountOut = ISwapRouter02(router).exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: tokenIn,
                tokenOut: tokenOut,
                fee: fee,
                recipient: address(this),
                amountIn: amountIn,
                amountOutMinimum: minAmountOut,
                sqrtPriceLimitX96: 0
            })
        );

        tradesToday += 1;
        volumeToday += amountIn;
        totalTrades += 1;

        // Position bookkeeping: buying tokenOut opens/extends a position,
        // selling it back (tokenOut == the other token) closes it.
        Position storage inPos = positions[tokenIn];
        if (inPos.amount > 0) {
            // closing (part of) the tokenIn position
            inPos.amount = inPos.amount > amountIn ? inPos.amount - amountIn : 0;
            if (inPos.amount == 0) {
                inPos.entryPrice = 0;
                inPos.openedAt = 0;
            }
        }
        Position storage outPos = positions[tokenOut];
        outPos.amount += amountOut;
        if (entryPrice > 0) {
            outPos.entryPrice = entryPrice;
            if (outPos.openedAt == 0) outPos.openedAt = block.timestamp;
        }

        emit TradeExecuted(tokenIn, tokenOut, amountIn, amountOut, fee, msg.sender);
    }

    // ---- Views ----

    function getPosition(address token) external view returns (uint256 amount, uint256 entryPrice, uint256 openedAt) {
        Position memory p = positions[token];
        return (p.amount, p.entryPrice, p.openedAt);
    }

    function vaultBalance(address token) external view returns (uint256) {
        return IERC20(token).balanceOf(address(this));
    }

    function dailyStats() external view returns (uint256 _dayStart, uint256 _tradesToday, uint256 _volumeToday) {
        return (dayStart, tradesToday, volumeToday);
    }

    // ---- Internal ----

    function _isAllowlisted(address token) internal view returns (bool) {
        return token == whsk || token == usdt;
    }

    function _rollDayIfNeeded() internal {
        uint256 today = block.timestamp / 1 days;
        if (today != dayStart) {
            dayStart = today;
            tradesToday = 0;
            volumeToday = 0;
        }
    }
}

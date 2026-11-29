// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "forge-std/Test.sol";
import "../src/ArgusVault.sol";

contract MockERC20 is IERC20 {
    string public name;
    uint8 public decimals = 18;
    mapping(address => uint256) public override balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    constructor(string memory _name) {
        name = _name;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function transfer(address to, uint256 amount) external override returns (bool) {
        require(balanceOf[msg.sender] >= amount, "insufficient");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external override returns (bool) {
        require(balanceOf[from] >= amount, "insufficient");
        require(allowance[from][msg.sender] >= amount, "allowance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function approve(address spender, uint256 amount) external override returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }
}

/// @notice Simulates HSKSwap exactInputSingle at a fixed 1 tokenIn -> 2 tokenOut
///         rate (minus nothing). Pulls tokenIn from caller, mints tokenOut.
contract MockRouter is ISwapRouter02 {
    MockERC20 public tokenA;
    MockERC20 public tokenB;

    constructor(MockERC20 _a, MockERC20 _b) {
        tokenA = _a;
        tokenB = _b;
    }

    function exactInputSingle(ExactInputSingleParams calldata p) external payable override returns (uint256 amountOut) {
        amountOut = p.amountIn * 2;
        require(amountOut >= p.amountOutMinimum, "slippage");
        // pull tokenIn from the vault
        if (p.tokenIn == address(tokenA)) {
            require(tokenA.transferFrom(msg.sender, address(this), p.amountIn));
            tokenB.mint(p.recipient, amountOut);
        } else {
            require(tokenB.transferFrom(msg.sender, address(this), p.amountIn));
            tokenA.mint(p.recipient, amountOut);
        }
    }
}

contract ArgusVaultTest is Test {
    ArgusVault vault;
    MockERC20 whsk;
    MockERC20 usdt;
    MockRouter router;
    address owner = address(0x1001);
    address agent = address(0x2002);
    address stranger = address(0x3003);

    uint256 constant MAX_TRADE = 10 ether;
    uint256 constant MAX_DAILY_TRADES = 3;
    uint256 constant MAX_DAILY_VOL = 20 ether;

    function setUp() public {
        whsk = new MockERC20("WHSK");
        usdt = new MockERC20("USDT");
        router = new MockRouter(whsk, usdt);
        vault = new ArgusVault(
            owner, agent, address(router), address(whsk), address(usdt),
            MAX_TRADE, MAX_DAILY_TRADES, MAX_DAILY_VOL, 500
        );
        // fund vault with WHSK
        whsk.mint(owner, 1000 ether);
        vm.startPrank(owner);
        whsk.approve(address(vault), 1000 ether);
        vault.deposit(address(whsk), 100 ether);
        vm.stopPrank();
    }

    function testTradeSucceedsAndRecordsPosition() public {
        vm.prank(agent);
        uint256 out = vault.executeSwap(address(whsk), address(usdt), 5 ether, 9 ether, 500, 2 ether);
        assertEq(out, 10 ether);
        (uint256 amt, uint256 entry,) = vault.getPosition(address(usdt));
        assertEq(amt, 10 ether);
        assertEq(entry, 2 ether);
        assertEq(vault.totalTrades(), 1);
    }

    function testOnlyAgentCanTrade() public {
        vm.prank(stranger);
        vm.expectRevert(ArgusVault.NotAgent.selector);
        vault.executeSwap(address(whsk), address(usdt), 1 ether, 1 ether, 500, 2 ether);
    }

    function testAgentCannotWithdraw() public {
        vm.prank(agent);
        vm.expectRevert(ArgusVault.NotOwner.selector);
        vault.withdraw(address(whsk), 1 ether, agent);
    }

    function testTradeTooLargeReverts() public {
        vm.prank(agent);
        vm.expectRevert(ArgusVault.TradeTooLarge.selector);
        vault.executeSwap(address(whsk), address(usdt), 11 ether, 1 ether, 500, 2 ether);
    }

    function testDailyTradeLimitReverts() public {
        for (uint256 i = 0; i < MAX_DAILY_TRADES; i++) {
            vm.prank(agent);
            vault.executeSwap(address(whsk), address(usdt), 1 ether, 1 ether, 500, 2 ether);
        }
        vm.prank(agent);
        vm.expectRevert(ArgusVault.DailyTradeLimitReached.selector);
        vault.executeSwap(address(whsk), address(usdt), 1 ether, 1 ether, 500, 2 ether);
    }

    function testDailyVolumeLimitReverts() public {
        vm.prank(agent);
        vault.executeSwap(address(whsk), address(usdt), 10 ether, 1 ether, 500, 2 ether);
        vm.prank(agent);
        vault.executeSwap(address(whsk), address(usdt), 10 ether, 1 ether, 500, 2 ether);
        vm.prank(agent);
        vm.expectRevert(ArgusVault.DailyVolumeLimitReached.selector);
        vault.executeSwap(address(whsk), address(usdt), 1 ether, 1 ether, 500, 2 ether);
    }

    function testNonAllowlistedTokenReverts() public {
        MockERC20 other = new MockERC20("OTHER");
        vm.prank(agent);
        vm.expectRevert(ArgusVault.TokenNotAllowlisted.selector);
        vault.executeSwap(address(other), address(usdt), 1 ether, 1 ether, 500, 2 ether);
    }

    function testPauseBlocksTrades() public {
        vm.prank(owner);
        vault.setPaused(true);
        vm.prank(agent);
        vm.expectRevert(ArgusVault.PausedVault.selector);
        vault.executeSwap(address(whsk), address(usdt), 1 ether, 1 ether, 500, 2 ether);
    }

    function testOwnerCanTightenLimits() public {
        vm.prank(owner);
        vault.setLimits(1 ether, 1, 1 ether, 100);
        assertEq(vault.maxTradeSize(), 1 ether);
    }

    function testDayRolloverResetsCounters() public {
        vm.prank(agent);
        vault.executeSwap(address(whsk), address(usdt), 1 ether, 1 ether, 500, 2 ether);
        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(agent);
        vault.executeSwap(address(whsk), address(usdt), 1 ether, 1 ether, 500, 2 ether);
        (, uint256 tradesToday,) = vault.dailyStats();
        assertEq(tradesToday, 1);
    }
}

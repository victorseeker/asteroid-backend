import express from 'express';
import cors from 'cors';
import { createPublicClient, http, hexToString, parseEther } from 'viem';
import { base } from 'viem/chains';
import 'dotenv/config';

import { connectDB, Token, Holder, Order } from './db.js';

// ================== 核心配置 ==================
// 🌟 重要：请将此处替换为你接收 Mint 费用的钱包地址
const TREASURY_ADDRESS = "0xb49d859f99c3090613d2aeb80ef522b75b1b5f4e"; 
const MINT_PRICE_ETH = "0.0005";
const MAX_MINT_PER_WALLET = 10;
const TOTAL_SUPPLY = 1000000; // 总量 100 万

const app = express();
app.use(cors());

const client = createPublicClient({
  chain: base,
  transport: http(process.env.BASE_RPC_URL),
});

async function startIndexer() {
  console.log("🚀 ASTEROID 商业级索引引擎已启动...");
  
  // 初始化代币参数
  await Token.updateOne(
    { tick: "asteroid" }, 
    { max: TOTAL_SUPPLY, limit: 1000 }, 
    { upsert: true }
  );

  client.watchBlocks({
    onBlock: async (block) => {
      const blockDetails = await client.getBlock({ 
        blockHash: block.hash, 
        includeTransactions: true 
      });

      for (const tx of blockDetails.transactions) {
        if (tx.input && tx.input !== '0x') {
          try {
            const text = hexToString(tx.input);
            if (text.includes('base-20')) {
              const data = JSON.parse(text.replace('data:,', ''));
              const userAddr = tx.from.toLowerCase();
              
              // ---------------- A. 处理 Mint (国库收款 + 限额 10 次) ----------------
              if (data.op === 'mint' && data.tick === 'asteroid') {
                const amount = parseInt(data.amt);
                const mintPriceWei = parseEther(MINT_PRICE_ETH);
                
                const token = await Token.findOne({ tick: "asteroid" });
                const holder = await Holder.findOne({ address: userAddr, tick: "asteroid" });
                
                const currentMintCount = holder ? holder.mintCount : 0;

                // 安全校验金字塔：
                // 1. 金额达标 2. 收款人是国库 3. 个人未超 10 次 4. 总量未超
                if (
                  tx.value >= mintPriceWei && 
                  tx.to?.toLowerCase() === TREASURY_ADDRESS.toLowerCase() &&
                  currentMintCount < MAX_MINT_PER_WALLET &&
                  token && token.minted + amount <= token.max
                ) {
                  await Holder.updateOne(
                    { address: userAddr, tick: "asteroid" },
                    { $inc: { balance: amount, mintCount: 1 } },
                    { upsert: true }
                  );
                  await Token.updateOne({ tick: "asteroid" }, { $inc: { minted: amount } });
                  console.log(`✅ 成功铸造: ${userAddr} | 进度: ${currentMintCount + 1}/10`);
                } else {
                  if (currentMintCount >= MAX_MINT_PER_WALLET) {
                    console.log(`🚫 拦截: 地址 ${userAddr} 已达到 10 次上限`);
                  } else if (tx.value < mintPriceWei) {
                    console.log(`⚠️ 拦截: 支付金额不足`);
                  }
                }
              }

              // ---------------- B. 处理挂单 (List) ----------------
              if (data.op === 'list' && data.tick === 'asteroid') {
                const amount = parseInt(data.amt); // 前端传 1000, 2000...
                const holder = await Holder.findOne({ address: userAddr, tick: "asteroid" });
                
                if (holder && holder.balance >= amount) {
                  // 冻结资产
                  await Holder.updateOne({ address: userAddr, tick: "asteroid" }, { $inc: { balance: -amount } });
                  // 创建订单
                  await Order.create({
                    seller: userAddr,
                    tick: "asteroid",
                    amount: amount,
                    price: data.price,
                    listTx: tx.hash
                  });
                  console.log(`🛒 挂单成功: ${userAddr} 以 ${data.price} ETH 卖出 ${amount} ASTEROID`);
                }
              }

              // ---------------- C. 处理购买 (Buy) ----------------
              if (data.op === 'buy' && data.id) {
                const order = await Order.findOne({ listTx: data.id, status: 'open' });
                if (order) {
                  const requiredValue = parseEther(order.price);
                  // 钱打给卖家 + 金额足够
                  if (tx.to?.toLowerCase() === order.seller.toLowerCase() && tx.value >= requiredValue) {
                    await Holder.updateOne(
                      { address: userAddr, tick: "asteroid" }, 
                      { $inc: { balance: order.amount } }, 
                      { upsert: true }
                    );
                    await Order.updateOne({ listTx: order.listTx }, { status: 'sold' });
                    console.log(`💰 交易成功: ${userAddr} 成功对接了订单 ${order.listTx}`);
                  }
                }
              }

              // ---------------- D. 处理撤单 (Cancel) ----------------
              if (data.op === 'cancel' && data.id) {
                const order = await Order.findOne({ listTx: data.id, seller: userAddr, status: 'open' });
                if (order) {
                  await Holder.updateOne({ address: userAddr, tick: "asteroid" }, { $inc: { balance: order.amount } });
                  await Order.updateOne({ listTx: order.listTx }, { status: 'canceled' });
                  console.log(`🚫 撤单成功: ${userAddr} 已收回 ${order.amount} 枚资产`);
                }
              }
            }
          } catch (e) {
            // 忽略非协议格式的干扰数据
          }
        }
      }
    }
  });
}

// ================== API 路由 ==================

// 1. 获取代币总体进度
app.get('/api/token/:tick', async (req, res) => {
  const token = await Token.findOne({ tick: req.params.tick });
  res.json({ success: true, data: token });
});

// 2. 获取市场挂单 (只显示进行中的)
app.get('/api/market/orders', async (req, res) => {
  const orders = await Order.find({ status: 'open' }).sort({ timestamp: -1 });
  res.json({ success: true, data: orders });
});

// 3. 查询特定地址的余额及已打次数
app.get('/api/balance/:address', async (req, res) => {
  try {
    const holder = await Holder.findOne({ 
      address: req.params.address.toLowerCase(), 
      tick: "asteroid" 
    });
    res.json({ 
      success: true, 
      balance: holder ? holder.balance : 0,
      mintCount: holder ? holder.mintCount : 0 
    });
  } catch (error) {
    res.json({ success: false, balance: 0, mintCount: 0 });
  }
});

// ================== 启动服务器 ==================
connectDB().then(() => {
const port = process.env.PORT || 3001; 
app.listen(port, '0.0.0.0', () => { // 🌟 '0.0.0.0' 确保外部可访问
  console.log(`🌐 引擎已在端口 ${port} 启动`);
  startIndexer();
});
});
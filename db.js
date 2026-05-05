import mongoose from 'mongoose';
import 'dotenv/config';

// 1. ASTEROID 代币信息表
const TokenSchema = new mongoose.Schema({
  tick: { type: String, required: true, unique: true },
  max: { type: Number, required: true },     // 此时应为 1,000,000
  limit: { type: Number, required: true },   // 每次 1,000
  minted: { type: Number, default: 0 }
});
export const Token = mongoose.model('Token', TokenSchema);

// 2. 资产持有与铸造计数表
const HolderSchema = new mongoose.Schema({
  address: { type: String, required: true },
  tick: { type: String, required: true },
  balance: { type: Number, default: 0 },
  mintCount: { type: Number, default: 0 }    // 🌟 新增：记录该地址已 Mint 的次数
});
// 建立复合索引，确保每个地址在 ASTEROID 下只有一条记录
HolderSchema.index({ address: 1, tick: 1 }, { unique: true });
export const Holder = mongoose.model('Holder', HolderSchema);

// 3. 市场订单表
const OrderSchema = new mongoose.Schema({
  seller: { type: String, required: true },
  tick: { type: String, required: true },
  amount: { type: Number, required: true },  // 数据库依然存储原始数字（如 5000）
  price: { type: String, required: true },   // 总售价（ETH）
  status: { type: String, default: 'open' }, // open, sold, canceled
  listTx: { type: String, required: true, unique: true }, // 挂单交易哈希
  timestamp: { type: Date, default: Date.now }
});
export const Order = mongoose.model('Order', OrderSchema);

// 数据库连接函数
export async function connectDB() {
  try {
    // 自动处理连接，如果密码里有特殊字符，记得在 .env 里处理转义
    await mongoose.connect(process.env.MONGO_URI);
    console.log("☁️ 云端 MongoDB 连接成功！");
  } catch (error) {
    console.error("🔴 云端数据库连接失败:", error);
    process.exit(1);
  }
}
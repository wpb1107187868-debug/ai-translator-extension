/**
 * 测试配置加载器
 * 优先从环境变量读取，避免把真实 API Key 提交到仓库。
 * 环境变量：AI_BASE_URL / AI_API_KEY / AI_MODEL
 * 未提供真实 Key 时 hasLiveConfig=false，集成测试会自动跳过。
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));

let example = {};
const examplePath = path.join(dir, 'test-config.example.json');
if (existsSync(examplePath)) {
  example = JSON.parse(readFileSync(examplePath, 'utf8'));
}

export const config = {
  baseUrl: process.env.AI_BASE_URL || example.baseUrl || 'https://api.deepseek.com',
  apiKey: process.env.AI_API_KEY || '',
  model: process.env.AI_MODEL || example.model || 'deepseek-v4-flash'
};

/** 是否具备真实 Key，可运行联网测试 */
export const hasLiveConfig =
  !!config.apiKey && !/your-api-key/i.test(config.apiKey) && config.apiKey.length > 10;

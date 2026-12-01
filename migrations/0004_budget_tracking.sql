-- 为上游 Key 表新增官方预算快照列（存储 JSON：Vibe Key / API Key 自动识别结果及 $300 / $30 实时预算）

ALTER TABLE api_keys ADD COLUMN budget_info TEXT;

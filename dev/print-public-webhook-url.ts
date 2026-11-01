import { publicWebhookUrl } from "../src/config/webhook-url.ts";

process.stdout.write(`${publicWebhookUrl(process.env)}\n`);

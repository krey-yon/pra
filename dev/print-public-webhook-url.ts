import { publicWebhookUrl } from "../src/webhook-url.ts";

process.stdout.write(`${publicWebhookUrl(process.env)}\n`);

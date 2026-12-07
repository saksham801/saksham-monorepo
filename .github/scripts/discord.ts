export interface DiscordEmbedField {
	name: string;
	value: string;
	inline?: boolean;
}

export interface DiscordNotification {
	title: string;
	description?: string;
	url?: string;
	color: number;
	fields: DiscordEmbedField[];
}

export interface DiscordWebhookPayload {
	embeds: Array<{
		title: string;
		description?: string;
		url?: string;
		color: number;
		fields: DiscordEmbedField[];
		timestamp: string;
		footer: { text: string };
	}>;
	allowed_mentions: { parse: string[] };
}

export type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export function createDiscordPayload(notification: DiscordNotification): DiscordWebhookPayload {
	return {
		embeds: [
			{
				title: notification.title.slice(0, 256),
				...(notification.description
					? { description: notification.description.slice(0, 4096) }
					: {}),
				...(notification.url ? { url: notification.url } : {}),
				color: notification.color,
				fields: notification.fields.slice(0, 25).map((field) => ({
					name: field.name.slice(0, 256),
					value: field.value.slice(0, 1024),
					...(field.inline === undefined ? {} : { inline: field.inline }),
				})),
				timestamp: new Date().toISOString(),
				footer: { text: "Saksham Monorepo | GitHub Actions" },
			},
		],
		allowed_mentions: { parse: [] },
	};
}

function isDiscordWebhookUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return (
			url.protocol === "https:" &&
			url.hostname === "discord.com" &&
			url.port === "" &&
			/^\/api\/webhooks\/\d+\/[^/]+$/.test(url.pathname) &&
			url.username === "" &&
			url.password === ""
		);
	} catch {
		return false;
	}
}

export function validateDiscordWebhookUrl(value: string): void {
	if (!isDiscordWebhookUrl(value)) {
		throw new Error("DISCORD_WEBHOOK_URL must be a Discord HTTPS webhook URL.");
	}
}

function wait(milliseconds: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function sendDiscordNotification(
	webhookUrl: string,
	payload: DiscordWebhookPayload,
	fetcher: Fetcher = fetch,
): Promise<void> {
	validateDiscordWebhookUrl(webhookUrl);

	for (let attempt = 1; attempt <= 3; attempt += 1) {
		let response: Response;
		try {
			response = await fetcher(webhookUrl, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(payload),
				redirect: "error",
				signal: AbortSignal.timeout(10_000),
			});
		} catch {
			if (attempt === 3) {
				throw new Error(
					"Discord notification failed after 3 attempts; webhook URL was not logged.",
				);
			}
			await wait(attempt * 1000);
			continue;
		}

		if (response.ok) return;
		if ((response.status === 429 || response.status >= 500) && attempt < 3) {
			const retryAfterHeader = response.headers.get("retry-after");
			const retryAfter = retryAfterHeader === null ? Number.NaN : Number(retryAfterHeader);
			await wait(
				Number.isFinite(retryAfter) ? Math.min(retryAfter * 1000, 5000) : attempt * 1000,
			);
			continue;
		}

		throw new Error(`Discord rejected the notification (HTTP ${response.status}).`);
	}
}

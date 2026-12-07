import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
	createDiscordPayload,
	sendDiscordNotification,
	type DiscordNotification,
	type Fetcher,
	validateDiscordWebhookUrl,
} from "./discord";

export interface ServiceCheck {
	name: string;
	url: string;
	healthy: boolean;
	status: number | null;
	responseTimeMs: number;
	error?: "timeout" | "network error";
}

export interface MonitoredService {
	name: string;
	url: string;
}

export type HealthState = Record<string, ServiceCheck>;

export const monitoredServices: MonitoredService[] = [
	{ name: "Portfolio", url: "https://sakshampy.in" },
	{ name: "Demo", url: "https://demo.sakshampy.in" },
	{ name: "Blogs", url: "https://blogs.sakshampy.in" },
];

const retryDelays = [1000, 2000];

function delay(milliseconds: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function checkWebsite(
	service: MonitoredService,
	fetcher: Fetcher = fetch,
): Promise<ServiceCheck> {
	const startedAt = performance.now();

	for (let attempt = 0; attempt < 3; attempt += 1) {
		const attemptStartedAt = performance.now();
		try {
			const response = await fetcher(service.url, {
				method: "GET",
				headers: { "user-agent": "saksham-monorepo-health-check/1.0" },
				redirect: "follow",
				signal: AbortSignal.timeout(10_000),
			});
			await response.body?.cancel();
			const healthy = response.status >= 200 && response.status < 400;
			if (healthy || (response.status < 500 && response.status !== 429) || attempt === 2) {
				return {
					...service,
					healthy,
					status: response.status,
					responseTimeMs: Math.round(performance.now() - attemptStartedAt),
				};
			}
		} catch (error) {
			if (attempt === 2) {
				return {
					...service,
					healthy: false,
					status: null,
					responseTimeMs: Math.round(performance.now() - attemptStartedAt),
					error:
						error instanceof Error && error.name === "TimeoutError"
							? "timeout"
							: "network error",
				};
			}
		}

		await delay(retryDelays[attempt]);
	}

	return {
		...service,
		healthy: false,
		status: null,
		responseTimeMs: Math.round(performance.now() - startedAt),
		error: "network error",
	};
}

export function transitionFor(
	previous: ServiceCheck | undefined,
	current: ServiceCheck,
): "down" | "recovery" | undefined {
	if (!current.healthy && previous?.healthy !== false) return "down";
	if (current.healthy && previous?.healthy === false) return "recovery";
	return undefined;
}

export function notificationForCheck(
	check: ServiceCheck,
	transition: "down" | "recovery",
): DiscordNotification {
	const detail = check.status === null ? check.error : `HTTP ${check.status}`;
	return {
		title: `Website ${transition === "down" ? "DOWN" : "RECOVERED"}: ${check.name}`,
		description:
			transition === "down"
				? `${check.name} is not responding with an expected HTTP status.`
				: `${check.name} is responding normally again.`,
		url: check.url,
		color: transition === "down" ? 0xed4245 : 0x57f287,
		fields: [
			{ name: "Status", value: detail ?? "Unknown", inline: true },
			{ name: "Response time", value: `${check.responseTimeMs} ms`, inline: true },
		],
	};
}

async function loadPreviousState(path: string): Promise<HealthState> {
	try {
		return JSON.parse(await readFile(path, "utf8")) as HealthState;
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return {};
		throw error;
	}
}

async function main(): Promise<void> {
	const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
	const statePath = process.env.HEALTH_STATE_PATH ?? ".health-state/health-state.json";
	if (!webhookUrl) {
		throw new Error("DISCORD_WEBHOOK_URL is not configured; health checks did not run.");
	}
	validateDiscordWebhookUrl(webhookUrl);

	const previous = await loadPreviousState(statePath);
	const results = await Promise.all(monitoredServices.map((service) => checkWebsite(service)));
	const transitions = results.flatMap((check) => {
		const transition = transitionFor(previous[check.name], check);
		return transition ? [{ check, transition }] : [];
	});

	for (const { check, transition } of transitions) {
		await sendDiscordNotification(
			webhookUrl,
			createDiscordPayload(notificationForCheck(check, transition)),
		);
		console.log(
			`${check.name}: ${transition}; HTTP ${check.status ?? check.error}, ${check.responseTimeMs} ms.`,
		);
	}

	await mkdir(dirname(statePath), { recursive: true });
	await writeFile(
		statePath,
		`${JSON.stringify(Object.fromEntries(results.map((result) => [result.name, result])), null, 2)}\n`,
	);
}

if (import.meta.main) {
	main().catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : "Website health check failed.");
		process.exitCode = 1;
	});
}

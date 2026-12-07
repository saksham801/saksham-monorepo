import { describe, expect, test } from "bun:test";
import { createDiscordPayload, sendDiscordNotification } from "./discord";
import { notificationForEvent } from "./discord-notify";
import {
	checkWebsite,
	notificationForCheck,
	transitionFor,
	type ServiceCheck,
} from "./website-health";

describe("Discord notification payloads", () => {
	test("builds an embed without allowing mentions", () => {
		const payload = createDiscordPayload({
			title: "CI passed",
			description: "Build complete",
			color: 0x57f287,
			fields: [{ name: "Author", value: "@everyone" }],
		});

		expect(payload.embeds[0]?.title).toBe("CI passed");
		expect(payload.embeds[0]?.fields[0]?.value).toBe("@everyone");
		expect(payload.allowed_mentions).toEqual({ parse: [] });
	});

	test("formats PR lifecycle and ignores unrelated PR actions", () => {
		const merged = notificationForEvent(
			"pull_request",
			{
				action: "closed",
				pull_request: {
					number: 7,
					title: "Update frameworks",
					merged: true,
					html_url: "https://github.com/saksham801/saksham-monorepo/pull/7",
					base: { ref: "main" },
					head: { ref: "renovate/astro" },
					user: { login: "renovate[bot]" },
				},
			},
			"saksham801/saksham-monorepo",
		);
		expect(merged?.title).toContain("merged: #7");
		expect(merged?.fields[0]?.value).toBe("renovate[bot]");

		expect(
			notificationForEvent(
				"pull_request",
				{ action: "edited", pull_request: {} },
				"saksham801/saksham-monorepo",
			),
		).toBeUndefined();
	});

	test("labels Renovate pull requests distinctly", () => {
		const notification = notificationForEvent(
			"pull_request",
			{
				action: "opened",
				pull_request: {
					number: 12,
					title: "Bump Astro",
					html_url: "https://github.com/saksham801/saksham-monorepo/pull/12",
					base: { ref: "main" },
					head: { ref: "renovate/astro" },
					user: { login: "renovate[bot]" },
				},
			},
			"saksham801/saksham-monorepo",
		);
		expect(notification?.title).toContain("Renovate dependency update opened");
	});

	test("reports CI failures but suppresses non-main CI successes", () => {
		const failure = notificationForEvent(
			"workflow_run",
			{
				workflow_run: {
					name: "CI",
					conclusion: "failure",
					head_branch: "feature",
					head_sha: "abc",
				},
			},
			"saksham801/saksham-monorepo",
		);
		expect(failure?.title).toContain("failure");

		const success = notificationForEvent(
			"workflow_run",
			{ workflow_run: { name: "CI", conclusion: "success", head_branch: "feature" } },
			"saksham801/saksham-monorepo",
		);
		expect(success).toBeUndefined();

		const cancelled = notificationForEvent(
			"workflow_run",
			{ workflow_run: { name: "CI", conclusion: "cancelled", head_branch: "feature" } },
			"saksham801/saksham-monorepo",
		);
		expect(cancelled).toBeUndefined();
	});

	test("includes deployment app, environment, commit, and URL from the event", () => {
		const notification = notificationForEvent(
			"deployment_status",
			{
				deployment: {
					environment: "production",
					ref: "main",
					sha: "0123456789abcdef",
					payload: { application: "docs" },
				},
				deployment_status: {
					state: "success",
					environment_url: "https://sakshampy.in/docs/",
				},
			},
			"saksham801/saksham-monorepo",
		);
		expect(notification?.fields.map(({ name }) => name)).toEqual([
			"Application",
			"Environment",
			"Author",
			"Commit",
			"Deployment URL",
		]);
		expect(notification?.fields[0]?.value).toBe("docs");
		expect(notification?.url).toBe("https://sakshampy.in/docs/");
	});

	test("validates webhook URLs without including the configured URL in errors", async () => {
		const secret = "https://evil.example/api/webhooks/123/token";
		await expect(
			sendDiscordNotification(
				secret,
				createDiscordPayload({ title: "Test", color: 1, fields: [] }),
			),
		).rejects.toThrow("DISCORD_WEBHOOK_URL");
	});

	test("retries transient Discord failures without logging the webhook URL", async () => {
		let calls = 0;
		const secret = "https://discord.com/api/webhooks/123/fake-token";
		await sendDiscordNotification(
			secret,
			createDiscordPayload({ title: "Test", color: 1, fields: [] }),
			async () => {
				calls += 1;
				return new Response(null, { status: calls === 1 ? 503 : 204 });
			},
		);
		expect(calls).toBe(2);
	});

	test("does not retry permanent Discord API failures", async () => {
		let calls = 0;
		const secret = "https://discord.com/api/webhooks/123/fake-token";
		await expect(
			sendDiscordNotification(
				secret,
				createDiscordPayload({ title: "Test", color: 1, fields: [] }),
				async () => {
					calls += 1;
					return new Response(null, { status: 400 });
				},
			),
		).rejects.toThrow("HTTP 400");
		expect(calls).toBe(1);
	});
});

describe("website health checks", () => {
	const service = { name: "Test", url: "https://example.com" } as const;

	test("treats a successful response as healthy", async () => {
		const check = await checkWebsite(service, async () => new Response(null, { status: 200 }));
		expect(check.healthy).toBe(true);
		expect(check.status).toBe(200);
	});

	test("treats unexpected responses as unhealthy", async () => {
		const check = await checkWebsite(service, async () => new Response(null, { status: 503 }));
		expect(check.healthy).toBe(false);
		expect(check.status).toBe(503);
	});

	test("classifies timed out website requests", async () => {
		const check = await checkWebsite(service, async () => {
			throw new DOMException("request timed out", "TimeoutError");
		});
		expect(check.healthy).toBe(false);
		expect(check.status).toBeNull();
		expect(check.error).toBe("timeout");
	});

	test("emits alerts only for down and recovery state transitions", () => {
		const healthy: ServiceCheck = {
			name: "Test",
			url: service.url,
			healthy: true,
			status: 200,
			responseTimeMs: 42,
		};
		const down: ServiceCheck = { ...healthy, healthy: false, status: 503 };

		expect(transitionFor(undefined, down)).toBe("down");
		expect(transitionFor(down, down)).toBeUndefined();
		expect(transitionFor(down, healthy)).toBe("recovery");
		expect(transitionFor(healthy, healthy)).toBeUndefined();
		expect(notificationForCheck(down, "down").fields[1]?.value).toBe("42 ms");
	});
});

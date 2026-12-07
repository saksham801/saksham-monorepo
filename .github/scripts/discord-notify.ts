import { readFile } from "node:fs/promises";
import { createDiscordPayload, sendDiscordNotification, type DiscordNotification } from "./discord";

type JsonRecord = Record<string, unknown>;

const colors = {
	blue: 0x5865f2,
	green: 0x57f287,
	red: 0xed4245,
	yellow: 0xfee75c,
} as const;

function record(value: unknown): JsonRecord {
	return value !== null && typeof value === "object" ? (value as JsonRecord) : {};
}

function text(value: unknown, fallback = "Unknown"): string {
	if (typeof value === "string" && value.length > 0) return value;
	if (typeof value === "number") return String(value);
	return fallback;
}

function httpsUrl(value: unknown): string | undefined {
	if (typeof value !== "string") return;
	try {
		const url = new URL(value);
		return url.protocol === "https:" ? url.toString() : undefined;
	} catch {
		return;
	}
}

function field(name: string, value: string, inline = true) {
	return { name, value: value.slice(0, 1024), inline };
}

function repositoryUrl(repository: string): string {
	return `https://github.com/${repository}`;
}

function deployedApplication(deployment: JsonRecord, environment: string): string {
	const payload = record(deployment.payload);
	const reported = [
		payload.application,
		payload.app,
		payload.worker_name,
		payload.workerName,
		payload.project,
	].find((value) => typeof value === "string" && value.length > 0);
	const name = text(reported, environment).toLowerCase();
	if (name === "saksham") return "portfolio";
	if (["portfolio", "blogs", "docs"].includes(name)) return name;
	return reported ? text(reported) : "Not provided by GitHub";
}

function makeNotification(
	title: string,
	description: string,
	url: string | undefined,
	color: number,
	fields: ReturnType<typeof field>[],
): DiscordNotification {
	return { title, description, url, color, fields };
}

export function notificationForEvent(
	eventName: string,
	event: JsonRecord,
	repository: string,
): DiscordNotification | undefined {
	const action = text(event.action, "");
	const repo = repositoryUrl(repository);

	if (eventName === "pull_request") {
		if (!["opened", "synchronize", "reopened", "closed"].includes(action)) return;
		const pullRequest = record(event.pull_request);
		const number = text(pullRequest.number, "?");
		const merged = action === "closed" && pullRequest.merged === true;
		const status = merged
			? "merged"
			: action === "closed"
				? "closed"
				: action === "synchronize"
					? "updated"
					: action;
		const author = text(record(pullRequest.user).login);
		const isRenovate = author === "renovate[bot]";
		const commit = text(record(pullRequest.head).sha);
		const base = text(record(pullRequest.base).ref);
		const head = text(record(pullRequest.head).ref);
		return makeNotification(
			`${isRenovate ? "Renovate dependency update" : "Pull request"} ${status}: #${number} ${text(pullRequest.title)}`,
			`${repository} | ${head} -> ${base}`,
			httpsUrl(pullRequest.html_url) ?? `${repo}/pull/${number}`,
			merged ? colors.green : action === "closed" ? colors.red : colors.blue,
			[
				field("Author", author),
				field("Branch", `${head} -> ${base}`, false),
				field("Commit", commit.slice(0, 12)),
			],
		);
	}

	if (eventName === "pull_request_review" || eventName === "pull_request_review_comment") {
		const pullRequest = record(event.pull_request);
		const review = record(event.review);
		const comment = record(event.comment);
		const isReview = eventName === "pull_request_review";
		const reviewStatus = isReview ? text(review.state, "submitted") : "comment";
		const body = text(isReview ? review.body : comment.body, "");
		const number = text(pullRequest.number, "?");
		return makeNotification(
			`PR ${reviewStatus}: #${number} ${text(pullRequest.title)}`,
			body.slice(0, 1000) || `${repository} | ${text(record(pullRequest.head).ref)}`,
			httpsUrl(isReview ? review.html_url : comment.html_url) ??
				httpsUrl(pullRequest.html_url) ??
				`${repo}/pull/${number}`,
			reviewStatus === "approved" ? colors.green : colors.yellow,
			[
				field("Author", text(record(isReview ? review.user : comment.user).login)),
				field(
					"Commit",
					text(review.commit_id, text(record(pullRequest.head).sha)).slice(0, 12),
				),
			],
		);
	}

	if (eventName === "issue_comment" && action === "created") {
		const issue = record(event.issue);
		const comment = record(event.comment);
		const isPullRequest = "pull_request" in issue;
		const number = text(issue.number, "?");
		const commentBody = text(comment.body, "");
		return makeNotification(
			`${isPullRequest ? "PR" : "Issue"} comment: #${number} ${text(issue.title)}`,
			commentBody.slice(0, 1000) || `${repository} | New comment`,
			httpsUrl(comment.html_url) ?? httpsUrl(issue.html_url) ?? repo,
			colors.blue,
			[field("Author", text(record(comment.user).login))],
		);
	}

	if (eventName === "issues" && ["opened", "closed", "reopened"].includes(action)) {
		const issue = record(event.issue);
		const number = text(issue.number, "?");
		return makeNotification(
			`Issue ${action}: #${number} ${text(issue.title)}`,
			`${repository} | ${text(record(issue.user).login)}`,
			httpsUrl(issue.html_url) ?? `${repo}/issues/${number}`,
			action === "closed" ? colors.green : colors.blue,
			[field("Author", text(record(issue.user).login))],
		);
	}

	if (eventName === "push" && text(event.ref) === "refs/heads/main") {
		const commit = record(event.head_commit);
		const sha = text(event.after, text(commit.id, ""));
		return makeNotification(
			`Push to main: ${text(commit.message, "Commit").split("\n")[0]}`,
			`${repository} | ${sha.slice(0, 12)}`,
			httpsUrl(event.compare) ?? (sha ? `${repo}/commit/${sha}` : repo),
			colors.blue,
			[
				field(
					"Author",
					text(record(commit.author).username, text(record(commit.author).name)),
				),
				field("Commit", sha.slice(0, 12)),
			],
		);
	}

	if (eventName === "release" && action === "published") {
		const release = record(event.release);
		return makeNotification(
			`Release published: ${text(release.name, text(release.tag_name))}`,
			`${repository} | ${text(record(release.author).login)}`,
			httpsUrl(release.html_url) ?? repo,
			colors.green,
			[field("Tag", text(release.tag_name))],
		);
	}

	if (eventName === "workflow_run") {
		const run = record(event.workflow_run);
		const conclusion = text(run.conclusion, "unknown");
		const name = text(run.name, "GitHub Actions workflow");
		const branch = text(run.head_branch);
		if (name.toLowerCase() === "discord notifications") return;
		const isCi = name.toLowerCase() === "ci";
		if (conclusion === "success" && !(isCi && branch === "main")) return;
		if (conclusion === "success" && isCi) {
			return makeNotification(
				"CI passed on main",
				`${repository} | ${branch} | ${text(run.head_sha).slice(0, 12)}`,
				httpsUrl(run.html_url) ?? repo,
				colors.green,
				[
					field("Author", text(record(run.actor).login)),
					field("Commit", text(run.head_sha).slice(0, 12)),
				],
			);
		}
		if (!["failure", "timed_out", "action_required"].includes(conclusion)) return;
		return makeNotification(
			`Workflow ${conclusion}: ${name}`,
			`${repository} | ${branch} | ${text(run.head_sha).slice(0, 12)}`,
			httpsUrl(run.html_url) ?? repo,
			colors.red,
			[
				field("Workflow", name),
				field("Author", text(record(run.actor).login)),
				field("Commit", text(run.head_sha).slice(0, 12)),
			],
		);
	}

	if (eventName === "deployment_status") {
		const status = record(event.deployment_status);
		const deployment = record(event.deployment);
		const state = text(status.state, "");
		if (!["in_progress", "success", "failure", "error"].includes(state)) return;
		const environment = text(deployment.environment);
		const application = deployedApplication(deployment, environment);
		const sha = text(deployment.sha, "");
		const url = httpsUrl(status.environment_url) ?? httpsUrl(status.target_url);
		return makeNotification(
			`Deployment ${state}: ${environment}`,
			`${repository} | ${text(deployment.ref)} | ${sha.slice(0, 12)}`,
			url || undefined,
			state === "success" ? colors.green : state === "in_progress" ? colors.blue : colors.red,
			[
				field("Application", application),
				field("Environment", environment),
				field("Author", text(record(status.creator).login)),
				field("Commit", sha.slice(0, 12)),
				...(url ? [field("Deployment URL", url, false)] : []),
			],
		);
	}

	return;
}

async function main(): Promise<void> {
	const eventName = process.env.GITHUB_EVENT_NAME;
	const eventPath = process.env.GITHUB_EVENT_PATH;
	const repository = process.env.GITHUB_REPOSITORY;
	const webhookUrl = process.env.DISCORD_WEBHOOK_URL;
	if (!eventName || !eventPath || !repository) {
		throw new Error("GitHub event context is incomplete; no notification was sent.");
	}

	const event = record(JSON.parse(await readFile(eventPath, "utf8")));
	const notification = notificationForEvent(eventName, event, repository);
	if (!notification) return;
	if (!webhookUrl) {
		throw new Error("DISCORD_WEBHOOK_URL is not configured; no notification was sent.");
	}

	await sendDiscordNotification(webhookUrl, createDiscordPayload(notification));
	console.log(`Sent ${eventName} notification for ${repository}.`);
}

if (import.meta.main) {
	main().catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : "Discord notification failed.");
		process.exitCode = 1;
	});
}

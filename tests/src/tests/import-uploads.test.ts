import { existsSync } from "node:fs";
import { mkdtemp, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
	CoreDetailsDocument,
	DeployImportJobDocument,
	ImportSource,
	UserImportReportsDocument,
} from "@ryot/generated/graphql/backend/graphql";
import { registerPasswordUser } from "src/setup/authentication-fixtures";
import { getGraphqlClient } from "src/utils";
import { expect, it, vi } from "vitest";

const url = process.env.API_BASE_URL as string;
const client = getGraphqlClient(url);
const headers = (key: string) => ({ Authorization: `Bearer ${key}` });

async function upload(key: string) {
	const body = new FormData();
	body.append("files[]", new Blob(["{}"]), "export.json");
	const response = await fetch(`${url}/backend/upload`, {
		body,
		method: "POST",
		headers: headers(key),
	});
	expect(response.status).toBe(200);
	const [path] = (await response.json()) as string[];
	return path;
}

const importFile = (key: string, exportPath: string) =>
	client.request(
		DeployImportJobDocument,
		{ input: { path: { exportPath }, source: ImportSource.GenericJson } },
		headers(key),
	);

it("accepts only the uploader's own file and cleans up after import", async () => {
	const owner = await registerPasswordUser(client);
	const other = await registerPasswordUser(client);
	const path = await upload(owner.apiKey);
	await expect(importFile(other.apiKey, path)).rejects.toThrow(
		"Invalid import upload",
	);
	expect(existsSync(path)).toBe(true);
	const result = await importFile(owner.apiKey, path);
	expect(result.deployImportJob).toBe(true);
	await vi.waitFor(
		async () => {
			const { userImportReports } = await client.request(
				UserImportReportsDocument,
				{},
				headers(owner.apiKey),
			);
			expect(userImportReports[0].wasSuccess).toBe(true);
			expect(existsSync(path)).toBe(false);
		},
		{ timeout: 15000 },
	);
});

it("rejects an external file and a symbolic link before queuing", async () => {
	const { apiKey } = await registerPasswordUser(client);
	const path = await upload(apiKey);
	const directory = await mkdtemp(join(tmpdir(), "ryot-import-"));
	const external = join(directory, basename(path));
	try {
		await writeFile(external, "{}");
		await expect(importFile(apiKey, external)).rejects.toThrow(
			"Invalid import upload",
		);
		await rm(path);
		await symlink(external, path);
		await expect(importFile(apiKey, path)).rejects.toThrow(
			"Invalid import upload",
		);
		const { userImportReports } = await client.request(
			UserImportReportsDocument,
			{},
			headers(apiKey),
		);
		expect(userImportReports).toEqual([]);
		expect(existsSync(external)).toBe(true);
	} finally {
		await rm(path, { force: true });
		await rm(directory, { recursive: true, force: true });
	}
});

it("checks every upload in a multi-file import", async () => {
	const owner = await registerPasswordUser(client);
	const other = await registerPasswordUser(client);
	const animePath = await upload(owner.apiKey);
	const mangaPath = await upload(other.apiKey);
	try {
		await expect(
			client.request(
				DeployImportJobDocument,
				{
					input: {
						source: ImportSource.Myanimelist,
						mal: { animePath, mangaPath },
					},
				},
				headers(owner.apiKey),
			),
		).rejects.toThrow("Invalid import upload");
		expect(existsSync(animePath)).toBe(true);
		expect(existsSync(mangaPath)).toBe(true);
	} finally {
		await rm(animePath, { force: true });
		await rm(mangaPath, { force: true });
	}
});

it("rejects an upload that exceeds the configured file size before import", async () => {
	const { apiKey } = await registerPasswordUser(client);
	const { coreDetails } = await client.request(CoreDetailsDocument);
	const path = await upload(apiKey);
	try {
		await truncate(path, coreDetails.maxFileSizeMb * 1024 * 1024 + 1);
		await expect(importFile(apiKey, path)).rejects.toThrow(
			"Invalid import upload",
		);
	} finally {
		await rm(path, { force: true });
	}
});

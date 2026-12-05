import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { loadExtensions } from "../mcp/extensions.ts";
import { loadConfig } from "../mcp/config.ts";

const temporary: string[] = [];

function agentDir(): string {
    const path = mkdtempSync(join(homedir(), ".pocket-mcp-test-"));

    temporary.push(path);
    mkdirSync(join(path, "extensions"));

    return path;
}

afterEach(() => {
    for (const path of temporary.splice(0)) {
        rmSync(path, { recursive: true, force: true });
    }
});

test("loads regular Pi extensions and collects factory and session-start MCP registrations", async () => {
    const dir = agentDir();

    writeFileSync(
        join(dir, "extensions", "jira.ts"),
        `export default function (pi) { pi.registerMcpServer("jira", { url: "https://example.test/mcp", description: "Tickets" }); }`,
    );
    writeFileSync(
        join(dir, "extensions", "docs.ts"),
        `export default function (pi) { pi.on("session_start", () => pi.registerMcpServer("docs", { url: "https://docs.test/mcp" })); }`,
    );

    const result = await loadExtensions(dir);

    assert.deepEqual(result.errors, []);
    assert.deepEqual(
        result.servers.map((server) => server.name),
        ["jira", "docs"],
    );
    assert.equal(result.servers[0]?.extensionPath.endsWith("jira.ts"), true);
    assert.equal("url" in result.servers[0]!.config, true);
    assert.equal((result.servers[0]!.config as { url: string }).url, "https://example.test/mcp");
    assert.equal((result.servers[1]!.config as { url: string }).url, "https://docs.test/mcp");
});

test("mcp.json takes precedence over same-name extension registrations", async () => {
    const dir = agentDir();

    writeFileSync(
        join(dir, "mcp.json"),
        JSON.stringify({ mcpServers: { jira: { url: "https://file.test/mcp" } } }),
    );

    const loaded = await loadConfig(dir, [
        {
            name: "jira",
            config: { url: "https://extension.test/mcp" },
            extensionPath: "/extensions/jira.ts",
        },
    ]);

    assert.deepEqual(loaded.errors, []);
    assert.equal(loaded.servers.length, 1);
    assert.equal(loaded.servers[0]?.source, undefined);
    assert.equal("url" in loaded.servers[0]!.config, true);
    assert.equal((loaded.servers[0]!.config as { url: string }).url, "https://file.test/mcp");
});

test("extension registrations become server entries with source metadata", async () => {
    const loaded = await loadConfig(agentDir(), [
        {
            name: "docs",
            config: { url: "https://docs.test/mcp", description: "Documentation" },
            extensionPath: "/extensions/docs.ts",
        },
    ]);

    assert.deepEqual(loaded.errors, []);
    assert.equal(loaded.servers.length, 1);
    assert.deepEqual(loaded.servers[0]?.source, { extensionPath: "/extensions/docs.ts" });
});

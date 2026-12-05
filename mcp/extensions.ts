/** Load regular Pi extensions and collect the MCP servers they register. */
import { homedir } from "node:os";
import {
    DefaultResourceLoader,
    ExtensionRunner,
    ModelRegistry,
    SessionManager,
    SettingsManager,
    type ExtensionActions,
    type ExtensionContextActions,
    type RegisteredMcpServer,
} from "@earendil-works/pi-coding-agent";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

export interface LoadedExtensions {
    servers: RegisteredMcpServer[];
    errors: string[];
}

/**
 * Use Pi's own resource loader so installed files, packages, and their dependencies resolve as they do in Pi.
 * Project-local extensions are excluded: this MCP bridge is shared by all Pocket sessions.
 */
export async function loadExtensions(agentDir: string): Promise<LoadedExtensions> {
    const cwd = homedir();
    const settings = SettingsManager.create(cwd, agentDir);

    // Do not load extensions from the owner's home directory as project resources.
    settings.setProjectTrusted(false);

    const resources = new DefaultResourceLoader({
        cwd,
        agentDir,
        settingsManager: settings,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
    });

    await resources.reload();
    const loaded = resources.getExtensions();
    const runtime = loaded.runtime;
    const errors = loaded.errors.map(({ path, error }) => `${path}: ${error}`);
    const runner = new ExtensionRunner(
        loaded.extensions,
        runtime,
        cwd,
        SessionManager.inMemory(),
        new ModelRegistry({} as ModelRuntime),
    );
    const noAction = () => undefined;
    const actions = new Proxy(Object.create(null) as object, {
        get: () => noAction,
    }) as ExtensionActions;
    const context: ExtensionContextActions = {
        getModel: () => undefined,
        getScopedModels: () => [],
        isIdle: () => true,
        isProjectTrusted: () => false,
        getSignal: () => undefined,
        abort: noAction,
        hasPendingMessages: () => false,
        shutdown: noAction,
        getContextUsage: () => undefined,
        compact: noAction,
        getSystemPrompt: () => "",
    };

    runner.setUIContext(undefined, "print");
    runner.bindCore(actions, context, {
        registerProvider: noAction,
        registerNativeProvider: noAction,
        unregisterProvider: noAction,
        registerVirtualModel: noAction,
        unregisterVirtualModel: noAction,
    });
    // The Pocket bridge owns connections. Do not dispatch mcp_servers_change to a regular extension's own connector.
    runtime.mcpServers.setChangeListener(undefined);
    runner.onError(({ extensionPath, error }) => errors.push(`${extensionPath}: ${error}`));

    try {
        // Regular extensions often register MCP servers from session_start rather than in their factory.
        await runner.emit({ type: "session_start", reason: "startup" });
    } finally {
        runtime.invalidate();
    }

    return { servers: runtime.mcpServers.list(), errors };
}

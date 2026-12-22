import localforage from "localforage";

export type AccountHandle = FileSystemFileHandle & {
    requestPermission(options: { mode: "read" }): Promise<PermissionState>;
};

type FilePicker = (options: { multiple: false; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<AccountHandle[]>;
const picker = (globalThis as typeof globalThis & { showOpenFilePicker?: FilePicker }).showOpenFilePicker;
export const supportsAccountHandle = Boolean(picker && globalThis.isSecureContext && localforage.supports(localforage.INDEXEDDB));

// 仅保存用户明确选择的文件句柄，不缓存账号内容。恢复必须由用户点击。
const store = supportsAccountHandle ? localforage.createInstance({ name: "canvas-account-picker", driver: localforage.INDEXEDDB }) : null;
const key = "relay-file";
export const loadHandle = async () => store ? store.getItem<AccountHandle>(key) : null;
export async function saveHandle(handle: AccountHandle | null) {
    if (!store) throw new Error("浏览器不支持记住文件");
    if (handle) await store.setItem(key, handle);
    else await store.removeItem(key);
}

export async function chooseHandle() {
    const handles = await picker!.call(window, { multiple: false, types: [{ description: "账号 JSON", accept: { "application/json": [".json"] } }] });
    return handles[0];
}

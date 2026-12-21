/** Only expose scheduling metadata. A raw task may contain a prompt, URLs and media. */
export function dispatchTasks(tasks: Record<string, unknown>[]) {
    const order = ["processing", "queued", "waiting_quota", "failed", "completed", "cancelled"];
    return tasks.flatMap(task => {
        if (!task || typeof task.id !== "string" || !["video", "image"].includes(String(task.kind))
            || typeof task.status !== "string" || !order.includes(task.status)) return [];
        return [{
            id: task.id,
            kind: String(task.kind),
            status: task.status,
            account: typeof task.account === "string" ? task.account : "",
            attempt: Number(task.attempt) || 0,
            created: Number(task.created_at) || 0,
            progress: typeof task.progress === "number" ? task.progress : undefined,
            resumeDay: typeof task.resume_day === "string" ? task.resume_day : undefined,
            waitReason: task.status === "waiting_quota"
                ? (/周额度/.test(String(task.last_error)) ? "周额度与赠送余额不足" : "等待视频次数恢复") : undefined,
        }];
    }).sort((a,b) => Math.min(3, order.indexOf(a.status)) - Math.min(3, order.indexOf(b.status)) || b.created - a.created);
}

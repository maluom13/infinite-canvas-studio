/** Only expose scheduling metadata and a small lifecycle trace. A raw task may contain a prompt, URLs and media. */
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
            accountLabel: typeof task.account_label === "string" ? task.account_label : "",
            attempt: Number(task.attempt) || 0,
            created: Number(task.created_at) || 0,
            progress: typeof task.progress === "number" ? task.progress : undefined,
            stage: typeof task.stage === "string" ? task.stage : undefined,
            steps: Array.isArray(task.steps)
                ? task.steps.filter((step): step is Record<string, unknown> => Boolean(step && typeof step === "object")).slice(-20).map((step) => ({
                    key: typeof step.key === "string" ? step.key : "step",
                    label: typeof step.label === "string" ? step.label : "任务进度",
                    detail: typeof step.detail === "string" ? step.detail : "",
                    status: typeof step.status === "string" ? step.status : "done",
                    at: Number(step.at) || 0,
                }))
                : [],
            resumeDay: typeof task.resume_day === "string" ? task.resume_day : undefined,
            waitReason: task.status === "waiting_quota"
                ? (/周额度/.test(String(task.last_error)) ? "周额度与赠送余额不足" : "等待视频次数恢复") : undefined,
        }];
    }).sort((a,b) => Math.min(3, order.indexOf(a.status)) - Math.min(3, order.indexOf(b.status)) || b.created - a.created);
}

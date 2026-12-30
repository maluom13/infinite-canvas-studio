import { CanvasNodeType, type CanvasNodeData } from "../../types/canvas";

type Target = { id: string; src: string };

function missingPoster(node?: CanvasNodeData) {
    return node?.type === CanvasNodeType.Video && !node.metadata?.posterKey ? node.metadata?.content : undefined;
}

/** 视口更新只替换待处理名单。已开始的封面继续制作，换素材、删除节点或切换项目才中止。 */
export function createVideoPosterQueue(
    makePoster: (target: Target, signal: AbortSignal) => Promise<void>,
    onFallbackChange?: (fallback: ReadonlyMap<string, string>) => void,
) {
    let active: { target: Target; controller: AbortController } | undefined;
    let pending: Target[] = [];
    const attempted = new Map<string, string>();
    const fallback = new Map<string, string>();

    const drain = async () => {
        if (active) return;
        while (pending.length) {
            const target = pending.shift()!;
            const controller = new AbortController();
            active = { target, controller };
            attempted.set(target.id, target.src);
            try {
                await makePoster(target, controller.signal);
            } catch {
                // 失效链接、跨域或解码失败不阻塞后面的素材，也不随每帧重试。
                if (!controller.signal.aborted) {
                    fallback.set(target.id, target.src);
                    onFallbackChange?.(new Map(fallback));
                }
            } finally {
                active = undefined;
            }
        }
    };

    return {
        update(visible: CanvasNodeData[], byId: ReadonlyMap<string, CanvasNodeData>) {
            const previousSize = fallback.size;
            for (const [id, src] of attempted) {
                if (missingPoster(byId.get(id)) !== src) {
                    attempted.delete(id);
                    fallback.delete(id);
                    if (active?.target.id === id) active.controller.abort();
                }
            }
            if (fallback.size !== previousSize) onFallbackChange?.(new Map(fallback));
            pending = [];
            for (const node of visible) {
                const src = missingPoster(node);
                if (!src || attempted.has(node.id)) continue;
                pending.push({ id: node.id, src });
                if (pending.length + (active ? 1 : 0) >= 3) break;
            }
            void drain();
        },
        stop() {
            pending = [];
            attempted.clear();
            fallback.clear();
            active?.controller.abort();
        },
    };
}

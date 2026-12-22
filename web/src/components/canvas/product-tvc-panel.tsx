import { Button, Input, Select } from "antd";
import { useRef } from "react";

import {
    PRODUCT_CATEGORY_OPTIONS,
    PRODUCT_TONE_OPTIONS,
    type ProductCategory,
    type ProductTvcTone,
} from "@/lib/canvas/product-tvc";

type ImageNodeOption = {
    id: string;
    title: string;
};

type ProductTvcPanelProps = {
    productName: string;
    sellingPoints: string;
    scene: string;
    audience: string;
    slogan: string;
    category: ProductCategory;
    tone: ProductTvcTone;
    productNodeId: string;
    productPreviewUrl: string;
    imageNodes: ImageNodeOption[];
    recognizing: boolean;
    recognizeNote: string;
    onProductNameChange: (val: string) => void;
    onSellingPointsChange: (val: string) => void;
    onSceneChange: (val: string) => void;
    onAudienceChange: (val: string) => void;
    onSloganChange: (val: string) => void;
    onCategoryChange: (val: ProductCategory) => void;
    onToneChange: (val: ProductTvcTone) => void;
    onSelectLocalImage: (file: File) => void;
    onSelectCanvasImage: (nodeId: string) => void;
    onRecognize: () => void;
    onRandomCopy: () => void;
    onRandomProduct: () => void;
    onClearImage: () => void;
    onMatrixGenerate?: () => void;
    onEvidencePlan?: () => void;
};

export function ProductTvcPanel(props: ProductTvcPanelProps) {
    const {
        productName,
        sellingPoints,
        scene,
        audience,
        slogan,
        category,
        tone,
        productNodeId,
        productPreviewUrl,
        imageNodes,
        recognizing,
        recognizeNote,
        onProductNameChange,
        onSellingPointsChange,
        onSceneChange,
        onAudienceChange,
        onSloganChange,
        onCategoryChange,
        onToneChange,
        onSelectLocalImage,
        onSelectCanvasImage,
        onRecognize,
        onRandomCopy,
        onRandomProduct,
        onClearImage,
        onMatrixGenerate,
        onEvidencePlan,
    } = props;
    const fileRef = useRef<HTMLInputElement | null>(null);

    return (

        <div className="grid gap-5 rounded-xl border border-current/10 p-4 sm:grid-cols-[minmax(180px,30%)_1fr]">
            <div className="min-w-0 space-y-2">
                <input ref={fileRef} type="file" accept="image/*" className="hidden" disabled={recognizing}
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) onSelectLocalImage(file);
                        event.target.value = "";
                    }}
                />
                <button type="button" disabled={recognizing} onClick={() => fileRef.current?.click()}
                    className="flex h-40 w-full cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-dashed border-current/20 bg-current/[0.03] text-sm hover:border-blue-500 sm:h-52" aria-label="选择本地商品图">
                    {productPreviewUrl ? <img src={productPreviewUrl} alt="商品原图" className="h-full w-full object-contain" /> : "＋ 上传商品原图"}
                </button>
                <div className="flex items-center gap-2">
                    <Button block disabled={recognizing} onClick={() => fileRef.current?.click()}>{productPreviewUrl ? "更换图片" : "本地上传"}</Button>
                    {productPreviewUrl && <Button disabled={recognizing} onClick={onClearImage}>清除</Button>}
                </div>
                <Select className="w-full" allowClear disabled={recognizing} placeholder="从画布选择商品图" aria-label="画布商品图"
                    value={productNodeId || undefined} onChange={(id) => onSelectCanvasImage(id || "")}
                    options={imageNodes.map((n) => ({ value: n.id, label: n.title || "图片节点" }))} />
                <Button block loading={recognizing} disabled={!productPreviewUrl && !productNodeId} onClick={onRecognize}>{recognizing ? "正在自动填写" : "AI 自动填写"}</Button>
            </div>
            <div className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>商品与广告文案</strong>
                    <div className="flex flex-wrap gap-2">
                        {onMatrixGenerate ? (
                            <Button
                                size="small"
                                type="primary"
                                ghost
                                disabled={recognizing || (!productPreviewUrl && !productNodeId)}
                                onClick={onMatrixGenerate}
                                title="基于当前商品图一键生成「16:9高奢 + 9:16种草 + 9:16带货」三套爆款方案与五平台文案并加入批量队列"
                            >
                                🔥 一图三爆款矩阵
                            </Button>
                        ) : null}
                        {onEvidencePlan ? (
                            <Button
                                size="small"
                                type="primary"
                                disabled={recognizing || (!productPreviewUrl && !productNodeId)}
                                onClick={onEvidencePlan}
                                title="只使用商品图和已确认资料生成三套视频方案，并附五平台发布文案卡"
                            >
                                📌 证据型投放
                            </Button>
                        ) : null}
                        {!productPreviewUrl && <Button size="small" disabled={recognizing} onClick={onRandomProduct}>随机商品</Button>}
                        <Button size="small" disabled={recognizing} onClick={onRandomCopy} title="有图时调用所选 Agent 看图重写广告语和旁白，保留生成设置；无图时按品类随机换文案">换一版文案</Button>
                    </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="grid min-w-0 gap-1 text-xs">商品品类
                        <Select className="w-full" value={category} onChange={onCategoryChange} options={PRODUCT_CATEGORY_OPTIONS} />
                    </label>
                    <label className="grid min-w-0 gap-1 text-xs">拍摄风格
                        <Select className="w-full" value={tone} onChange={onToneChange} options={PRODUCT_TONE_OPTIONS.map((t) => ({ value: t.value, label: t.label }))} />
                    </label>
                    {([
                        ["商品名称", productName, onProductNameChange, "例如 手工陶瓷杯"],
                        ["广告语", slogan, onSloganChange, "例如 一杯，慢下来"],
                        ["核心卖点", sellingPoints, onSellingPointsChange, "材质、外形和使用体验"],
                        ["拍摄场景", scene, onSceneChange, "地点、光线与氛围"],
                        ["目标人群", audience, onAudienceChange, "产品适合谁"],
                    ] as const).map(([label, value, change, placeholder]) => (
                        <label key={label} className={label === "核心卖点" ? "grid min-w-0 gap-1 text-xs sm:col-span-2" : "grid min-w-0 gap-1 text-xs"}>
                            {label}
                            <Input.TextArea autoSize={{ minRows: label === "核心卖点" ? 2 : 1 }} value={value} disabled={recognizing}
                                placeholder={placeholder} onChange={(event) => change(event.target.value)} />
                        </label>
                    ))}
                </div>
                {recognizeNote && <div role="status" className="break-words text-xs opacity-75">{recognizeNote}</div>}
            </div>
        </div>
    );
}

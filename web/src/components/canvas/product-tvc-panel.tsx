import { Button, Input, Select, Tag } from "antd";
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
    } = props;
    const fileRef = useRef<HTMLInputElement | null>(null);

    return (
        <div className="space-y-2.5 rounded-lg border border-amber-500/30 bg-amber-500/[0.04] p-3">
            <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onSelectLocalImage(f);
                    e.target.value = "";
                }}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                    <span>🛍️ 单图商品宣传大片 (TVC)</span>
                    <span className="font-normal text-stone-500">（全程强锁商品原图不走样 · 商业广告四幕分镜）</span>
                </div>
                <Tag color="gold" className="m-0 text-[11px]">支持 衣服 / 被子 / 杯子 / 玩具 / 美妆 / 数码</Tag>
            </div>

            {/* 商品主图选择 + 缩略图预览 */}
            <div className="flex items-center gap-3">
                <div
                    onClick={() => fileRef.current?.click()}
                    className="flex h-20 w-20 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-dashed border-amber-500/40 bg-stone-900/10 hover:border-amber-500 dark:bg-white/5"
                    title="点击上传商品原图"
                >
                    {productPreviewUrl ? (
                        <img src={productPreviewUrl} alt="商品图" className="h-full w-full object-cover" />
                    ) : (
                        <span className="px-1 text-center text-[11px] text-stone-400">+ 上传商品图</span>
                    )}
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                        <Button size="small" type={productPreviewUrl && !productNodeId ? "primary" : "default"} onClick={() => fileRef.current?.click()}>
                            上传本地商品图
                        </Button>
                        <Select
                            size="small"
                            className="min-w-[160px] flex-1"
                            allowClear
                            placeholder="或选画布已有商品图片"
                            value={productNodeId || undefined}
                            onChange={(v) => onSelectCanvasImage(v || "")}
                            options={imageNodes.map((n) => ({ value: n.id, label: n.title || "图片节点" }))}
                        />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <Select
                            size="small"
                            value={category}
                            onChange={(v) => onCategoryChange(v as ProductCategory)}
                            options={PRODUCT_CATEGORY_OPTIONS}
                        />
                        <Select
                            size="small"
                            value={tone}
                            onChange={(v) => onToneChange(v as ProductTvcTone)}
                            options={PRODUCT_TONE_OPTIONS.map((t) => ({ value: t.value, label: t.label }))}
                        />
                    </div>
                </div>
            </div>

            {/* AI 识别 + 随机文案（已上传商品图时禁止把商品名随机成无关商品，避免图文不符） */}
            <div className="flex flex-wrap items-center gap-2">
                <Button size="small" type="primary" ghost loading={recognizing} disabled={!productPreviewUrl} onClick={onRecognize}>
                    🔍 AI 识别商品
                </Button>
                <Button size="small" disabled={recognizing} onClick={onRandomCopy} title="保留商品名，按品类随机换卖点 / 场景 / 人群 / 广告语 / 调性">
                    🎲 随机卖点场景
                </Button>
                {productPreviewUrl ? (
                    <Button size="small" disabled={recognizing} onClick={onClearImage} title="清除当前商品图后可重新上传或随机换品">
                        清除商品图
                    </Button>
                ) : (
                    <Button size="small" disabled={recognizing} onClick={onRandomProduct} title="连商品名一起随机（未上传图时开拍会自动生成棚拍商品图）">
                        🎲 随机商品
                    </Button>
                )}
                {recognizeNote ? <span className="min-w-0 flex-1 truncate text-[11px] text-amber-600 dark:text-amber-400" title={recognizeNote}>{recognizeNote}</span> : null}
            </div>

            {/* 商品名 + 卖点 + 场景 + 人群 + 广告语 */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Input
                    size="small"
                    value={productName}
                    onChange={(e) => onProductNameChange(e.target.value)}
                    placeholder="商品名（如：云朵鹅绒被 / 潮玩手办）"
                />
                <Input
                    size="small"
                    className="sm:col-span-2"
                    value={sellingPoints}
                    onChange={(e) => onSellingPointsChange(e.target.value)}
                    placeholder="核心卖点（如：轻盈蓬松、亲肤透气、高级质感）"
                />
                <Input
                    size="small"
                    value={scene}
                    onChange={(e) => onSceneChange(e.target.value)}
                    placeholder="拍摄场景（如：晨光原木卧室）"
                />
                <Input
                    size="small"
                    value={audience}
                    onChange={(e) => onAudienceChange(e.target.value)}
                    placeholder="目标人群（如：都市通勤女性）"
                />
                <Input
                    size="small"
                    value={slogan}
                    onChange={(e) => onSloganChange(e.target.value)}
                    placeholder="广告语（如：盖上一朵云）"
                />
            </div>
            <div className="text-[11px] text-stone-500">流程：上传商品图 → 自动识别填写 → 锁品生成商业首帧图 → <b>逐段生成商品视频</b> → 自动配乐合成大片</div>
        </div>
    );
}

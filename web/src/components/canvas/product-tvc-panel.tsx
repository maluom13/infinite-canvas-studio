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
    category: ProductCategory;
    tone: ProductTvcTone;
    productNodeId: string;
    productPreviewUrl: string;
    imageNodes: ImageNodeOption[];
    onProductNameChange: (val: string) => void;
    onSellingPointsChange: (val: string) => void;
    onCategoryChange: (val: ProductCategory) => void;
    onToneChange: (val: ProductTvcTone) => void;
    onSelectLocalImage: (file: File) => void;
    onSelectCanvasImage: (nodeId: string) => void;
};

export function ProductTvcPanel(props: ProductTvcPanelProps) {
    const {
        productName,
        sellingPoints,
        category,
        tone,
        productNodeId,
        productPreviewUrl,
        imageNodes,
        onProductNameChange,
        onSellingPointsChange,
        onCategoryChange,
        onToneChange,
        onSelectLocalImage,
        onSelectCanvasImage,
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

            {/* 商品名 + 卖点 */}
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
                    placeholder="核心卖点或想拍的场景（如：轻盈蓬松、晨光卧室、高级质感）"
                />
            </div>
        </div>
    );
}

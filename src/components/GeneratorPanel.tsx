import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Dices, Sparkles, Wand2 } from 'lucide-react';
import {
  CATEGORY_ARCHETYPES,
  generateVariants,
  type GeneratedAsset,
} from '../engine/proceduralGenerator';
import { useProjectStore } from '../store/useProjectStore';
import type {
  AccessoryOption,
  AssetArchetype,
  AssetCategory,
  ColorScheme,
  FacingOption,
  GeneratorOptions,
  OutlineStyle,
  ShadingStyle,
  WeaponOption,
} from '../types/project';

const AssetThumb: React.FC<{
  asset: GeneratedAsset;
  width: number;
  height: number;
  selected: boolean;
  onClick: () => void;
}> = ({ asset, width, height, selected, onClick }) => {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(asset.pixels), width, height), 0, 0);
  }, [asset, width, height]);

  return (
    <button
      onClick={onClick}
      className="checker-bg"
      style={{
        padding: 4,
        borderRadius: 6,
        border: selected ? '2px solid var(--accent)' : '1px solid var(--border-subtle)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 2,
      }}
      title={asset.name}
    >
      <canvas
        ref={ref}
        className="pixelated"
        style={{ width: 56, height: 56 }}
      />
    </button>
  );
};

export const GeneratorPanel: React.FC = () => {
  const { project, applyProceduralAsset } = useProjectStore();

  const [category, setCategory] = useState<AssetCategory>('character');
  const [archetype, setArchetype] = useState<AssetArchetype>('knight');
  const [seed, setSeed] = useState<number>(1024);
  const [weapon, setWeapon] = useState<WeaponOption>('sword');
  const [accessory, setAccessory] = useState<AccessoryOption>('cape');
  const [facing, setFacing] = useState<FacingOption>('right');
  const [outlineStyle, setOutlineStyle] = useState<OutlineStyle>('dark');
  const [shading, setShading] = useState<ShadingStyle>('cel');
  const [colorScheme, setColorScheme] = useState<ColorScheme>('auto');
  const [selectedVariantIdx, setSelectedVariantIdx] = useState(0);

  const handleCategoryChange = (cat: AssetCategory) => {
    setCategory(cat);
    const list = CATEGORY_ARCHETYPES[cat];
    setArchetype(list[0].id);
    setSelectedVariantIdx(0);
  };

  const options: GeneratorOptions = useMemo(
    () => ({
      category,
      archetype,
      seed,
      width: project.width,
      height: project.height,
      weapon,
      accessory,
      facing,
      outlineStyle,
      shading,
      colorScheme,
    }),
    [
      category,
      archetype,
      seed,
      project.width,
      project.height,
      weapon,
      accessory,
      facing,
      outlineStyle,
      shading,
      colorScheme,
    ],
  );

  const variants = useMemo(() => generateVariants(options, 4), [options]);
  const chosenAsset = variants[selectedVariantIdx] ?? variants[0];

  const randomizeSeed = () => {
    setSeed(Math.floor(Math.random() * 8999) + 1000);
    setSelectedVariantIdx(0);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="panel-section">
        <div className="section-title">
          <span>程序化素材生成</span>
          <span className="mono" style={{ color: 'var(--accent)' }}>离线即时生成</span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
          {(
            [
              ['character', '角色'],
              ['monster', '怪物'],
              ['item', '装备道具'],
              ['tile', '地砖景物'],
            ] as Array<[AssetCategory, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              className={`btn-surface ${category === id ? 'active' : ''}`}
              style={{ padding: '5px 4px', fontSize: 11 }}
              onClick={() => handleCategoryChange(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="form-grid-2">
          <label className="field-label">
            <span>原型模板</span>
            <select
              value={archetype}
              onChange={(e) => {
                setArchetype(e.target.value as AssetArchetype);
                setSelectedVariantIdx(0);
              }}
            >
              {CATEGORY_ARCHETYPES[category].map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field-label">
            <span>配色方案</span>
            <select
              value={colorScheme}
              onChange={(e) => setColorScheme(e.target.value as ColorScheme)}
            >
              <option value="auto">随机协调配色</option>
              <option value="azure">苍穹冰蓝</option>
              <option value="crimson">炽焰绯红</option>
              <option value="emerald">森之翡翠</option>
              <option value="gold">皇家金辉</option>
              <option value="shadow">暗影紫曜</option>
              <option value="neon">赛博霓虹</option>
            </select>
          </label>
        </div>

        {(category === 'character' || category === 'monster') && (
          <div className="form-grid-2">
            <label className="field-label">
              <span>手持武器</span>
              <select
                value={weapon}
                onChange={(e) => setWeapon(e.target.value as WeaponOption)}
              >
                <option value="sword">长剑</option>
                <option value="axe">战斧</option>
                <option value="staff">法杖</option>
                <option value="bow">长弓</option>
                <option value="dagger">匕首</option>
                <option value="none">无武器</option>
              </select>
            </label>

            <label className="field-label">
              <span>配饰外观</span>
              <select
                value={accessory}
                onChange={(e) => setAccessory(e.target.value as AccessoryOption)}
                disabled={category !== 'character'}
              >
                <option value="cape">披风</option>
                <option value="helmet">骑士盔</option>
                <option value="hat">法师帽</option>
                <option value="wings">羽翼</option>
                <option value="horns">恶魔角</option>
                <option value="none">无配饰</option>
              </select>
            </label>
          </div>
        )}

        <div className="form-grid-2">
          <label className="field-label">
            <span>描边风格</span>
            <select
              value={outlineStyle}
              onChange={(e) => setOutlineStyle(e.target.value as OutlineStyle)}
            >
              <option value="dark">深色硬描边</option>
              <option value="tinted">色相融合描边</option>
              <option value="none">无描边</option>
            </select>
          </label>

          <label className="field-label">
            <span>明暗着色</span>
            <select
              value={shading}
              onChange={(e) => setShading(e.target.value as ShadingStyle)}
            >
              <option value="cel">赛璐珞三阶</option>
              <option value="dither">棋盘格抖动</option>
              <option value="flat">扁平纯色</option>
            </select>
          </label>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
          <label className="field-label" style={{ flex: 1 }}>
            <span>随机种子 (Seed)</span>
            <input
              type="number"
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value) || 0)}
              className="mono"
            />
          </label>
          {category === 'character' && (
            <label className="field-label" style={{ width: 92 }}>
              <span>朝向</span>
              <select
                value={facing}
                onChange={(e) => setFacing(e.target.value as FacingOption)}
              >
                <option value="right">3/4 侧右</option>
                <option value="front">正面站立</option>
              </select>
            </label>
          )}
          <button
            className="btn-surface"
            onClick={randomizeSeed}
            title="随机更换种子"
            style={{ height: 28 }}
          >
            <Dices size={14} />
            <span>摇一摇</span>
          </button>
        </div>
      </div>

      <div className="panel-section">
        <div className="section-title">
          <span>4 款候选变体 (点击选用)</span>
          <span className="mono">{chosenAsset?.name}</span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
          {variants.map((v, idx) => (
            <AssetThumb
              key={`${v.name}_${idx}`}
              asset={v}
              width={project.width}
              height={project.height}
              selected={selectedVariantIdx === idx}
              onClick={() => setSelectedVariantIdx(idx)}
            />
          ))}
        </div>

        <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
          <button
            className="btn-surface"
            style={{ flex: 1 }}
            onClick={() => applyProceduralAsset(chosenAsset, false)}
          >
            <Sparkles size={13} />
            <span>应用到当前帧</span>
          </button>
          <button
            className="btn-primary"
            style={{ flex: 1 }}
            onClick={() => applyProceduralAsset(chosenAsset, true)}
          >
            <Wand2 size={13} />
            <span>应用并生成动作</span>
          </button>
        </div>
      </div>
    </div>
  );
};

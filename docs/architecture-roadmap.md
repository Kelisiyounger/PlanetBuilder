# PlanetBuilder 统一架构与四阶段演进路线

> 日期：2026-12-08  
> 适用仓库：`PlanetBuilder`（package name: `messenger-copy`）  
> 核心定位：**Messenger 风格的可玩微型记忆星球** —— 用统一的 Messenger 画面风格与第三人称交互手感，游玩官方现世星球、可坍缩自建的多边形星球，以及未来由照片 3DGS 重建的微型记忆空间。

---

## 1. 为什么需要收口？

截至 2026-12-08，仓库已同时具备四个能力切片，但缺少统一的主干约束：

1. **入口混杂**：主页 `/` 并列暴露了 6 个历史测试模式按钮，同时独立存在 `/editor` 与 `/tools/avatar-export`，开发切片与玩家路径混在一起。
2. **渲染与地形割裂**：烘焙现世星球采用手绘描边 + 3D LUT + 薄荷云天空；可编辑星球采用 Oskar 对偶六边形网格 + 星空月亮 + 简化水面。
3. **底座体验未完全对齐原站**：跟随相机存在硬位移限速（`CAMERA_MAX_SPEED = 3`）和强制指针锁交互，视角转动有明显的滞后拉扯感，且未接入 `Shift` 冲刺与原站右肩偏置、行走柔和自动回正。

---

## 2. 统一三层架构

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Layer 3：AI 照片重建小空间（远期特色：离线生成 → 在线热插拔）              │
│  [单图/视频] ─► 旋转视角渲染 + 图像模型补全 ─► ooosplat/Brush ─► .spz  │
│  前端通过 @sparkjsdev/spark (SplatMesh) 挂入 PlanetDecoration         │
│  部署到星球地块时，触发 Layer 2 WFC 局部坍缩，自动生成基座/入口台阶/庭院 │
├──────────────────────────────────────────────────────────────────────┤
│ Layer 2：球面智能建造与自然系统（核心攻关：WFC 坍缩 + Pocket City 质感）  │
│  Goldberg 对偶网格（EditableTile：center / corners / edgeNeighbors）   │
│   ├─ 局部约束坍缩器（Local WFC）：按邻居 brush + Δlevel 自动变形模块    │
│   │   （连排建筑/转角/庭院/码头/跨水拱桥/高差石阶/悬崖护栏）              │
│   ├─ 高程驱动水文与季节（参考 Pocket City）：流动河流、悬崖瀑布、四季色板 │
│   └─ 局部增量更新：仅重建变动地块及 1~2 跳邻域，编辑保持 60fps           │
├──────────────────────────────────────────────────────────────────────┤
│ Layer 1：Messenger 核心运行时与手感基线（最先稳固）                      │
│  单 WebGLRenderer (AppController) + 原站 followCamera 球面跟随手感      │
│  统一渲染预设（3D LUT + 描边 + 阴影 + 云海）+ 角色动画(idle/run/sprint/air)│
└──────────────────────────────────────────────────────────────────────┘
```

### 外部参考与技术落点

| 参考对象 | 借鉴要点 | 落点模块 |
| --- | --- | --- |
| **Messenger 原站** (`messenger.abeto.co`) | `followCamera` 球坐标阻尼 + 右肩偏置 `[-0.65, 0, 1]` + 无强制指针锁拖拽环视 + 行走自动柔和回正；`idle/run/sprint/air` 动作权重混合与输入缓冲跳跃 | `src/lib/messenger/pointerLook.ts`, `walkController.ts`, `walkCharacter.ts` |
| **Oskar Stålberg** (`Polygonal Planet` / `Townscaper`) | 对偶网格拓扑邻接表（`edgeNeighbors`）+ 确定性邻域规则 / 局部 WFC 坍缩 + 模块贴合变形 | `src/lib/planets/editableTerrain.ts` + 新增 `src/lib/planets/wfc/` |
| **《Pocket City》Skill** (`april-zhu.com/pocketcity`) | 真实高程/水文驱动河流与悬崖瀑布、海面闪光、四季色板；后续支持真实 DEM/OSM 数据投影到球面网格 | `src/lib/planets/` + `src/lib/messenger/createEditablePlanet.ts` |
| **[ooolabdev/ooosplat](https://github.com/ooolabdev/ooosplat)** + **`@sparkjsdev/spark`** | 离线一键训练导出 `.spz`/`.sog`；Three.js 原生 WebGL2 `SplatMesh` 与三角网格和角色做正确深度遮挡 | 未来 `src/lib/planets/splatDecoration.ts` + 独立离线脚本 |

---

## 3. 四阶段推进路线

### Phase 1：系统收口 & 原站手感对齐（已完成 ✅）

- **目标**：收拢混乱入口，打牢原站跟随相机、拖拽/锁定双模视角、冲刺与跳跃手感。
- **核心任务**：
  1. **视角与输入重构**：支持**左键/右键拖拽直接环视**（免强制指针锁，也保留双击切换指针锁与滚轮缩放），兼容 WASD / 方向键、`Shift` 冲刺、`Space` 跳跃、`E` 交互（`src/lib/messenger/pointerLook.ts`）。
  2. **原站 `followCamera` 对齐**：移除造成“视角漂移/卡顿”的 `CAMERA_MAX_SPEED` 硬位移限速与重复四元数 slerp，改为球坐标 `(yaw, pitch, radius)` 独立指数阻尼 + 右肩微偏置 + 前瞻偏移 + 行走时柔和自动回正（按侧向夹角 `sin(|Δyaw|)` 加权）+ 平滑避障伸缩（`src/lib/messenger/walkController.ts`）。
  3. **动作与跳跃衔接**：接入 `avatar-sprint.drc` 冲刺循环（`introAssets.ts`, `walkCharacter.ts`）；加入起跳缓冲（`90ms` jump buffer）、土狼时间（`100ms` coyote time）、起跳 `0.08s` / 落地 `0.14s` 区分化 crossfade，以及 `JUMP_CAMERA_FOLLOW_RATIO = 0.35` 跳跃垂直跟随衰减。
  4. **入口收口**：首页 `/` 默认进入 **游戏流程（`game`）**，主界面仅保留简洁的 **「直接进入现世 / 完整开场流程」** 与 **「星球工坊（/editor）」** 两个主入口，原 6 个技术验证模式折叠进可展开的「开发者调试模式」抽屉（`?mode=` 与 `?planet=` 直达 URL 完全保留兼容）；操作提示条下移至画面底部居中，不再遮挡角色。
- **验收（2026-12-08 已通过）**：
  - `svelte-check --tsconfig ./tsconfig.json`：0 errors, 0 warnings。
  - `vitest --run --project server`：9 个测试文件、60 个用例全部通过（含新增的冲刺、跳跃缓冲与球面相机集成测试）。
  - Playwright 无头浏览器端到端实测：默认 `/` 进入 `game` 流程，点击「开始游戏」无报错切入现世；免指针锁鼠标拖拽环视（`yawDelta = 0.588 rad`）、空格跳跃起落（峰值 `airOffset = 0.379` 落地归 `0`）、`Shift+W` 冲刺均验证通过。

### Phase 2：球面坍缩引擎（WFC）+ Pocket City 自然系统

- **目标**：在现有 Goldberg 五/六边形对偶网格上实现“部署即自适应坍缩”。
- **核心任务**：
  1. 基于 `EditableTile.edgeNeighbors` 构建 `TileSocket` 与局部约束坍缩器（支持 1~2 跳局部重算）。
  2. 首批上下文模块：连排/转角/独立城镇建筑、临水码头、跨水拱桥、高差石阶、围合庭院。
  3. 高程水文与季节：基于 `level` 梯度生成流动河流与 `Δlevel >= 2` 悬崖瀑布；新增春夏秋冬 4 套季节调色板。
  4. 渲染风格统一：为可编辑星球提供 **Messenger 手绘描边 + 3D LUT** 风格预设开关。

### Phase 3：3DGS 场景挂载底座

- **目标**：打通外部 `.spz` 资产导入并融合进星球世界。
- **核心任务**：
  1. 接入 `@sparkjsdev/spark`（`SparkRenderer` + `SplatMesh`）。
  2. `PlanetDecoration` 扩展 `kind: 'splat'`（URL/本地文件 + 占地半径 + 入口朝向 + 简易碰撞代理）。
  3. 部署时自动调用 Phase 2 局部坍缩器，为 3DGS 小空间整平基座、生成入口台阶与周边围合。

### Phase 4：单图 → 旋转补全 → 迭代 3DGS 离线管线

- **目标**：把单张照片自动化重建成可部署的 360° 微缩记忆空间。
- **核心任务**：
  1. 独立本地 Python/Node 管线：单图初始深度/点云重建 → 环绕渲染新视角 + 空洞 Mask → 图像补全模型修补缺口 → 喂入 Brush / `ooosplat` 迭代训练 2~3 轮。
  2. 导出轻量化 `.spz` 与碰撞盒并推送至星球工坊资产库。

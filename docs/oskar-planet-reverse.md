# Polygonal Planet（Oskar Stålberg）逆向记录

> 目标：<https://oskarstalberg.com/game/planet/planet.html>  
> 日期：2026-12-04  
> 说明：仅做学习与重写参考；提取出的代码/资源版权归 Oskar Stålberg，不进入仓库、不再分发。

---

## 1. 结论

- 可以反向，而且入口很直接：页面本身是 **Unity WebGL** 构建。
- 版本：**Unity 5.3.0f4**。
- 构建方式：**IL2CPP + asm.js**，不是 Mono。
  - `Build.js` 是 Emscripten/asm.js 编译后的 Unity 引擎 + 游戏 C++；
  - `Build.data` 是 UnityFS 资源包；
  - `global-metadata.dat` 嵌在 `Build.data` 末尾（offset `10630083`，version 16）。
- 因此：
  - **能提取**：Unity 资源、场景层级、MonoScript 类名、IL2CPP 类型表、材质参数、Shader 名、纹理名、部分编译产物；
  - **不能直接得到**：干净的 C# 源码。C# 已被 IL2CPP 转成 C++ 再编译成 asm.js，Build.js 里没有符号/方法名。
  - 方法体只能通过 IL2CPP 元数据 + asm.js 反汇编/运行时观察来逼近，成本远高于 Messenger 的 JS bundle。

## 2. 构建产物

| 文件 | 下载后大小 | 说明 |
| --- | ---: | --- |
| `Release/Build.data` | 13,823,797 B | UnityFS 资源包，头部 `UnityFS` / `5.3.0f4` |
| `Release/Build.js` | 22,772,027 B | Emscripten/asm.js Unity 引擎 + IL2CPP 代码 |
| `Release/Build.mem` | 1,579,132 B | 初始内存镜像 |
| `Release/UnityLoader.js` | 36,785 B | Unity 5.x 加载器 |
| `global-metadata.dat` | 3,193,714 B | 从 Build.data offset `10630083` 提取，version 16 |

提取工具：UnityPy 1.25.4（临时安装在 `%TEMP%/oskar-planet/pylibs`，未进仓库）。

## 3. 资源清单

UnityPy 读取结果：

| 类型 | 数量 |
| --- | ---: |
| GameObject | 636 |
| Transform | 600 |
| MeshRenderer / MeshFilter | 355 / 355 |
| Mesh | 329 |
| MonoBehaviour | 156 |
| MonoScript | 136 |
| Shader | 41 |
| CGProgram | 27 |
| Material | 24 |
| Texture2D | 29 |
| Sprite | 13 |
| AudioClip | 11 |

### 关键材质

| 材质 | 主要参数 |
| --- | --- |
| `Land_Top_C` | `_TopTex0/1/2`, `_SideTex`, `_Height0/1/2`, `_Color0/1/2`, `_Radius`, `_SunDir`, `_Shade` |
| `Cliffs_C` | `_TopTex0/1/2`, `_SideTex`, `_Height0/1/2`, `_BeachColor`, `_Ao0/1/2`, `_radius` |
| `Planet` | `_MainTex`（Water_N）, `_FoamTex`（Water_C）, `_FoamColor`, `_Radius`, `_Color2` |
| `Water` | `_Color` |
| `Ice` | `_MainTex`, `_EmissionTex`, `_Cutoff` |
| `Houses2_C` | `_MainTex`, `_EmissionTex`, `_Cutoff` |
| `Walls_C` | `_MainTex`, `_EmissionTex`, `_Ao0/1/2` |
| `Foliage` / `Spruce` / `Djungle` | `_MainTex`, `_FolTex`, `_DryColor`, `_Cutoff` |
| `Atmosphere` | 半透明 `_Color` / `_Cube` |
| `Cloud` | `_Cube`, `_Dither`, `_MainTex` |

### 关键纹理

`Land_Top_C`、`Grass`、`Forest_Top_C`、`Cliffs_C`、`Land_Details_C`、`Water_C`、`Water_N`、`Houses2_C`、`Houses2_E`、`Walls3`、`ForestGround`、`Town_Ground_C`、`Ice`、`Spruce`、`Djungle`、`Cloud`、`Stars`、`SpaceBg`、`moon_c`、`moon_n`。

## 4. 场景结构

关键 GameObject 与组件：

```text
TileMaster
  Transform
  MeshFilter / MeshRenderer      # 运行时生成，MeshFilter.m_Mesh = 0
  CameraHandle
  TileManager
  Planet
  TerrainGenerator
  Camera
  AoCamera
  BlurOptimized

Brushes
  BrushSet
  UiButtonSet
  AudioSource

WaterFlow
  FluidSystem
  MeshFilter / MeshRenderer

CloudFlow
  FluidSystem
  Atmosphere

SunQuad
  SunBillboard

moon / Sun / Sky / CloudParticles ...
```

刷子对象（每个都带 `Brush`、`HeightMaterial`、`VertMaterial`、`ModuleDealer`、`UiButton`）：

- `Land`
- `Water`
- `Town`
- `Spruce`
- `Djungle`
- `Ice`
- `Savannah`
- `Walls`
- `Hills`
- `Coast`
- `Triangle_Walls` / `Triangle_Hills` / `Triangle_Town` / `Triangle_Water` / `Triangle_Ground` / `Triangle_Forest` / `Triangle_Ice` / `Triangle_Coast` / `Triangle_Bridges` 等

`TileMaster` 的 MeshFilter 在场景里没有静态 mesh，`m_Mesh = 0`，说明星球网格是运行时生成的，不是预烘焙模型。

## 5. 游戏类结构（IL2CPP 类型表）

游戏命名空间下的 52 个类型（索引 1702–1753）：

```text
AoCamera, Atmosphere, BridgeMaterial, Brush, BrushSet, BrushSize,
CameraHandle, Cloud, CubeCamera, CubeMesh, EventCamera, DragMode,
PlanetCast, FluidSystem, FoliageBouncer, GameEdge, FluidEdge,
Relation, GameTriangle, BridgeTrigger, GameVert, FluidVert,
HeightMaterial, Ints, Module, ModuleInfo, ModuleDealer,
Moon, EventWatcher, GameCamera, InputHandler, mouseClick, state,
Node, TileDeformer, TileMaterial, WaterCamera, Planet,
PlanetMaster, PlanetParticles, PlanetSize, SkyBox, Sun,
SunBillboard, TerrainGenerator, TileManager, UiBlog, UiButton,
UiButtonSet, UiPlanet, UiQuality, VertMaterial
```

从类型名、场景层级和字段/方法字符串可以还原出大致架构：

### 5.1 地形网格

- `GameVert` / `GameEdge` / `GameTriangle`
  - 共享的球面三角网格图；
  - 顶点、边、三角形各自保存关系和属性；
  - `GameTriangle` 负责：`TriangleMiddleHeight`、`TriangleInfluences`、`DrawTriangle`、`DrawOpposites`、`ComposeHeightMaterial`、`CalculateAo`、`MergeModules`、`DeformMeshes`。
- `TileDeformer`
  - 依据刷子/高度修改网格顶点；
  - 与 `TileManager` 配合更新局部三角形。
- `TileManager`
  - 运行时网格管理：`SetupTexture`、`ClearTexture`、`InvertMesh`、`poles`、`gameEdges`、`gameVertsDict`、`fluidSystems`、`cubeAo`、`cubeLand`、`cubeClick`。
- `TerrainGenerator`
  - `GeneratePlanet`、`PickBrush`、`origBrush`、`vertsToUpdate`、`trianglesToUpdate`、`trianglesToLateUpdate`。
  - 说明它是**在运行时生成并分批更新三角形网格**，而不是像当前项目那样每个地块一个独立 prism。

### 5.2 刷子与材质

- `BrushSet` 持有一组 `Brush`，`BrushSet.SelectBrush` 选择当前刷子。
- `Brush` 可能包含：
  - `heightMaterials` / `vertMaterials` / `tileMaterials`
  - `linkedBrushes`
  - `moduleDealer`
  - `heightOffset` / `randomLength` / `randomSize` / `probablility`
  - `debrisColor` / `dustColor`
  - `inAudio` / `outAudio` / `upAudio` / `downAudio`
- `HeightMaterial` / `VertMaterial` / `TileMaterial` 负责根据刷子类型决定高度和顶点/纹理表现。
- 场景中的 `Land`、`Water`、`Town`、`Spruce`、`Djungle`、`Ice`、`Savannah`、`Walls` 就是这些 Brush 的可视化/配置对象。

### 5.3 建筑/植被模块

- `ModuleDealer` / `Module` / `ModuleInfo`
  - 在每个三角形/顶点上按概率、尺寸、随机长度放置模块；
  - 建筑、树木、墙体、桥等都是 module prefab；
  - `MergeModules` 会把模块合并到网格批次；
  - 这解释了为什么原站建筑不是写死在地形里，而是由刷子规则生成/放置的。

### 5.4 水流与云

- `FluidSystem` / `FluidEdge` / `FluidVert`
  - `WaterFlow` 和 `CloudFlow` 各挂一个 FluidSystem；
  - 水/云不是单纯平面，而是沿网格边流动的系统；
  - 这与当前项目用球壳水面 + 屏幕空间泡沫不同。

### 5.5 相机与交互

- `CameraHandle`、`GameCamera`、`PlanetCast`、`EventCamera`、`InputHandler`、`mouseClick`、`DragMode`、`UiPlanet`、`UiQuality`。
- 原站的交互核心是：
  - 选择刷子 → 在星球上点击/拖拽；
  - `PlanetCast` 把屏幕射线投到星球；
  - `InputHandler` 区分点击/拖拽/缩放；
  - `TileDeformer` 修改局部网格。

## 6. 对当前 PlanetBuilder 的直接启示

### 6.1 当前实现与原始实现的差异

当前项目第一版：

- 每个三角地块独立生成顶面 + 侧壁，组成一个 BufferGeometry；
- 每次点击重建整颗星球的几何和碰撞；
- 刷子只有“抬高/降低”；
- 建筑是单独 prefab，通过装饰系统摆放；
- 水面是简化球壳。

原站：

- 一张共享的 `GameVert/GameEdge/GameTriangle` 网格；
- 局部 `TileDeformer` 更新，不重建整颗星球；
- `Brush` 定义高度、材质、模块和概率；
- 建筑/树木/墙/桥由 `ModuleDealer` 按刷子规则自动分布；
- 水/云是 edge-based fluid system。

### 6.2 建议的下一版架构

1. **共享网格**
   - 改成一次生成顶点/边/三角形图；
   - 地块 level 只修改周围顶点高度；
   - 不再每点一次重建整张 geometry。

2. **Brush 数据化**
   - 定义 `BrushDefinition`：
     - `heightOffset`
     - `topColor` / `sideColor` / 3 段高度色
     - `moduleAsset` / `moduleProbability` / `moduleScale`
     - `linkedBrushes`
   - 刷子集合：Land、Water、Town、Forest/Spruce、Djungle、Ice、Savannah、Walls、Hills、Coast。
   - 迁移当前“抬高/降低”为 Brush 的高度参数。

3. **模块系统**
   - 把当前“建筑直接放置”保留为手动 mode；
   - 增加自动 mode：选中 Town/Forest 刷子，规则性散布建筑/树木；
   - `ModuleDealer` 式概率/尺寸/随机长度；
   - 建筑、树木、墙体、桥都作为 module prefab。

4. **材质**
   - 当前顶点色 + MeshStandardMaterial 只是原型；
   - 原站 `Land_Top_C` 用 3 段 top texture + side texture + `_Height0/1/2` + `_BeachColor` 做混色；
   - 可先用 3 色高度渐变替代纹理，后续再上自定义 shader。

5. **局部更新**
   - 第一版不追求流体系统；
   - 先做局部顶点/三角形更新和 AO 近似；
   - 水面先保持球壳，后续再考虑 edge flow。

## 7. 不能直接做到的事

- 不能从 Build.js 直接恢复 C# 方法体；名称/字段/类型有，逻辑需要结合行为与反汇编推断。
- 不能把提取的贴图、网格、shader 直接提交到本仓库；仅作参考。
- 原站是 2016 年左右的 Unity 5.3 构建，很多实现（GAO、fluid、brushes）与现代 Three.js 结构不能一比一平移，需要重写。

## 8. 下一步建议

优先按“共享网格 + 数据化 Brush + ModuleDealer”迭代当前可编辑星球：

1. 把 `editableTerrain.ts` 从逐地块 prism 改为共享顶点图；
2. 把 `PlanetEditor` 的地形工具改成 Brush 面板；
3. 把当前建筑 prefab 接入自动模块分布；
4. 用 3 段高度色/材质近似 Land_Top_C，而不是纯顶点色；
5. 最后再接水流和云。

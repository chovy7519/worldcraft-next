# 城市生成开源工程：源码阅读记录

记录日期：2026-11-10。范围为 GitHub 公开页面展示的指定文件，分支可能变化，未取得精确 commit。直接访问 Git 远端时 DNS 调用失败，因此未克隆、运行、测试或逐文件审计；以下是**局部静态源码分析**，不是完整逆向，也不证明运行结果。建议后续固定 commit 并复现。

## 1. ProbableTrain / MapGenerator

项目：[仓库](https://github.com/ProbableTrain/MapGenerator)；[源码目录](https://github.com/ProbableTrain/MapGenerator/tree/master/src/ts/impl)。`package.json` 的 license 字段为 `LGPL-3.0-only`；仓库同时包含 GPL 与 LGPL 文本，具体哪些文件和依赖适用哪些条款需单独检查。项目包中 `test` 脚本只是报错占位，不能视为已通过自动测试。代码依赖及素材应分别审阅。[来源](https://github.com/ProbableTrain/MapGenerator/blob/master/package.json)

### 数据流与源码证据

1. [tensor_field.ts](https://github.com/ProbableTrain/MapGenerator/blob/master/src/ts/impl/tensor_field.ts)：维护网格与径向基础场；`samplePoint` 在非陆地返回零张量，没有场时回退默认网格，否则累加加权场，还可叠加公园和全局旋转噪声。
2. [integrator.ts](https://github.com/ProbableTrain/MapGenerator/blob/master/src/ts/impl/integrator.ts)：采样张量主或次方向，提供 Euler 和名为 RK4 的积分器。Euler 将场方向乘以步长。
3. [streamlines.ts](https://github.com/ProbableTrain/MapGenerator/blob/master/src/ts/impl/streamlines.ts)：分别维护主/次方向的空间存储与线集合。参数包括种子间隔、碰撞距离、步长、连接距离和角度、种子尝试上限、路径迭代上限及简化容差。采样用 `Math.random`，生成方向与上一方向点积为负时反转，处理特征向量方向不连续。代码注释提示小间距全量生成可能阻塞 UI。
4. [polygon_finder.ts](https://github.com/ProbableTrain/MapGenerator/blob/master/src/ts/impl/polygon_finder.ts)：从图节点进行有方向的路径遍历寻找多边形，接着可缩进、细分；以多边形平均点过滤水体和公园。代码中注明需进一步按面积和长宽比过滤；平均点判别不保证整个多边形避开水体。

### 数值和工程注意

**源码观察**：所标记的 `RK4Integrator` 在 `point + Vector.fromScalar(dstep/2)` 和 `point + Vector.fromScalar(dstep)` 取样，并复用一个中间采样；它没有按常见经典 RK4 的上一阶段方向构造四个独立采样位置。因此，不能仅凭名称断定其为标准 RK4，也没有在此证明该方法的误差或视觉效果。建议独立实现标准 Euler/RK2/RK4，对常量场、径向场和旋转场做步长收敛测试，不直接复制该段。[源码](https://github.com/ProbableTrain/MapGenerator/blob/master/src/ts/impl/integrator.ts)

`Math.random` 的使用意味着仅给 WorldCraft 一个种子并不能控制这部分随机采样；若独立实现应传入项目的确定性随机源，并测试相同输入可复现。面积缩进、细分、中心点过滤也不能替代本项目要求的路面避让、临路和多边形完整相交检查。

### 可借鉴的接口划分

`Field.sample(point) → tensor` → `Integrator.step(point, axis)` → `Tracer.trace(seed)` → 路网拓扑化 → 街区生成。每一层可输出可视化状态与失败原因。WorldCraft 的 `src/road-network.mjs` 已有节点、路段和局部编辑；字段生成应作为新的上游候选来源，而不是绕过现有拓扑与场景验证。

## 2. thepearson / procedural-city

项目：[仓库](https://github.com/thepearson/procedural-city)；[RoadGenerator.ts](https://github.com/thepearson/procedural-city/blob/main/src/core/RoadGenerator.ts)。仓库页面标注 MIT；分发时仍须核对实际许可证、依赖和资源。仅阅读道路生成文件，未验证其他模块如何处理其输出。

### 道路生成流程

`Segment` 包含起终点、角度、道路类型（highway/street）和状态；`generate` 从中心放置四条主路种子，使用队列逐个处理候选。对候选调用 `applyLocalConstraints`：裁到场地边界、寻找现有线段的最近交点并截断、在吸附半径内尝试吸附已有端点或线段最近点；允许继续生长的路段再按 grid、radial 或 organic 模式产生后继。

### 值得借鉴与待补足之处

- 候选提出和约束处理分开，便于项目提供“为什么被拒绝/截断”的解释与交互预览。
- 该文件中截断候选到交点或已有路段中间时，**未看到在同一函数内拆分已有边或建立节点邻接**。不能因此断言整个项目未做拆分；需继续检查下游。WorldCraft 若需街区，应显式把所有交点平面化并验证拓扑。
- 该函数遍历已有线段做碰撞与吸附；随规模增大可考虑空间索引，但性能须测量。它以 `Math.random` 决定部分分支，不能直接满足当前项目的确定性要求。
- 其文件展示的是固定边界和少量规则的示例，而非经过规划设计校准的真实道路模型。

## 3. 与 WorldCraft 的接入边界

| 现有位置 | 当前可核验能力 | 实验的接入建议 |
|---|---|---|
| `src/polygonal.mjs:makeRoadAxes` | 生成现有规则路网和斜路轴 | 添加独立候选生成模式，保留默认模式和旧数据兼容 |
| `src/road-network.mjs:normalizeRoadNetwork` | 接收并规范化节点/边；曲线采用采样 | 将流线转为支持的节点和路段表示；先核查现有边类型与曲线约束，不假设任意折线可直接输入 |
| `src/road-network.mjs:splitRoadEdge` | 已暴露道路拆分编辑操作 | 核对其只针对现有编辑流程的约束；生成时仍需完整交点拆分与事务回滚 |
| `src/polygonal.mjs:assignParcels` | 既有地块划分 | 为临街面宽、形状及可建面积补充可解释校验；与当前几何表示的凸性限制分开评估 |
| `src/spatial.mjs:validateSpatialInvariants` | 对支持的几何模式调用相应校验 | 在场景验收前增加新路网的图不变量，复用已有几何不变量 |

以上是设计建议，不表示接口已实现。先做离线纯数据实验，固定平面与曲线案例，再考虑 UI；基准至少比较确定性、交叉是否拆分、连通分量、地块临路比例与耗时。

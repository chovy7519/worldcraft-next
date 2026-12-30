# PCG 城市空间：资源索引与项目实施路线

**研究范围更新：** 本文的 WorldCraft 对应关系仅是早期实验参考；长期研究目标与独立的跨尺度框架见 [城市空间生成长期研究框架](PCG_LONG_HORIZON_RESEARCH.md)。

整理日期：2026-11-10。此文是首批公开资料索引，补充 [聚落研究](PROCEDURAL_SETTLEMENT_RESEARCH.md)，不是穷尽性文献综述。检索覆盖公开网页、学术搜索、GitHub、YouTube 和 Bilibili；X、Instagram、Telegram 未获得足够可核验的一手内容，不能据此宣称覆盖完整。搜索结果可能遗漏付费、登录或未索引资源。视频根据公开介绍索引，未完整观看；第三方工程未下载、运行或逐文件逆向。以下项目架构描述以公开 README 为依据。

后续补充见 [第二批资源与算法方案](PCG_CITY_RESEARCH_EXPANSION.md)。

指定第三方工程的局部源码阅读见 [源码分析记录](PCG_SOURCE_ANALYSIS.md)。

## 一、理论层：先理解城市形成和可控性

| 资源 | 方法与用途 | 获取与复用 |
|---|---|---|
| [城市生成技术综述，Kelly & McCabe 2006](https://arrow.tudublin.ie/itbj/vol7/iss2/5/) | 道路、建筑与城市形态的早期技术分类；适合扩展文献追踪 | 公开阅读；版权依原文 |
| [虚拟世界程序建模综述，Smelik 等](https://doi.org/10.1111/cgf.12276) | 地形、道路、城市、建筑的层次关系与人工控制 | 出版页；全文与许可视来源 |
| [Procedural Modeling of Cities，Parish & Müller 2001](https://cgl.ethz.ch/Downloads/Publications/Papers/2001/p_Par01.pdf) | 地图驱动，候选道路的全局目标与局部约束；区分生成、校验 | 作者 PDF；不等于代码授权 |
| [Interactive Procedural Street Modeling，Chen 等 2008](https://peterwonka.net/Publications/pdfs/2008.SG.Chen.InteractiveProceduralStreetModeling.pdf) | 张量场混合网格、放射、水岸方向，沿特征方向追踪路网并交互编辑 | 作者 PDF；不等于代码授权 |
| [Procedural Modelling of Urban Road Networks](https://cgg.mff.cuni.cz/publications/procedural-modelling-of-urban-road-networks/) | 多个聚落生长、融合形成复杂网络，适合多中心城市 | 作者机构提供论文；依原文版权 |
| [任意地形村落生成，Emilien 等 2012](https://perso.liris.cnrs.fr/egalin/Articles/2012-villages.pdf) | 兴趣图驱动选址，建筑与道路交替增长，适用村落模式 | 作者 PDF |
| [地形道路生成，Galin 等 2010](https://perso.liris.cnrs.fr/egalin/Articles/2010-roads.pdf) | 各向异性代价最短路径连接已知端点；坡度与障碍影响走向 | 作者 PDF |
| [土地利用与交通交互的 agent 模型](https://arxiv.org/abs/2211.01959) | 模拟用地与交通反馈；需要假设与校准，不应视为真实预测 | 预印本；查看单篇许可 |
| [CityX](https://arxiv.org/abs/2407.17572) | 可控、大规模 3D 城市；可对比大世界生成与资产复用 | 预印本；查看单篇许可 |

## 二、算法层：可直接转化为设计任务

| 阶段 | 输入 → 输出 | 技术选择与验收 |
|---|---|---|
| 环境 | 高程、水体、边界、中心 → 成本图和方向场 | 将禁建区作为硬约束，坡度与距离作为软成本；可视化各图层 |
| 路网 | 种子、方向场、已有道路 → 平面节点/边 | 张量主次方向追踪；吸附、相交拆边、终止距离、角度和密度约束。检查交叉均有节点、无零长边、连通性 |
| 街区 | 平面路网和路幅 → 街区多边形 | 明确半边结构及内外环，处理悬挂边、桥和孔洞；面积与道路覆盖守恒 |
| 地块 | 街区、沿街边 → 可建设地块 | 沿街面宽、进深、面积和形状控制递归分割；失败时保留未分割街区并报告原因 |
| 功能/建筑 | 地块、可达性、用途、风格 → 建筑实例 | 用途加权与可达性；先退界和入口朝向，再生成体量/形状语法；校验建筑落在地块且不压路 |
| 评估 | 多随机种子与地形 → 指标分布 | 连通分量、路段长度、节点度、街区面积、临街比例、坡度和碰撞；与人工样例对照，而非只看单张渲染图 |

建议接入 WorldCraft：先在 `src/road-network.mjs` 前增加可视化方向场和候选线生成，继续复用现有编辑拓扑与验证；再改善 `src/polygonal.mjs` 的临街地块与用途分配。山地成本可与独立的 `src/village.mjs` 实验对照。以上均为建议，尚未实现或验证。

## 三、工程实现层：公开项目线索

| 项目 | 可查到的实现路线 | 权利及验证状态 |
|---|---|---|
| [symbios-tensor](https://github.com/TheJanusStream/symbios-tensor) | README 描述高度图张量 → RK2 流线 → 空间哈希吸附/拆边 → 图简化与曲线 → 街区、地块、网格；还列出分块流式接口 | README 声明 MIT；依赖另查。平坦地形街区退化被列为已知限制。仅查 README，未运行 |
| [agent-jp-citygen](https://github.com/junya-tashiro/agent-jp-citygen) | README 描述道路运行时、Blender 建筑原型、沿路布局、碰撞检查和测试；可参考生成数据与渲染解耦 | README 声明代码 MIT，字体及依赖另有许可；未运行 |
| [procedural_city_generation](https://github.com/josauder/procedural_city_generation) | Python 城市生成与 Blender 可视化；作为语言和展示管线对照 | 许可与实现细节待核验；未运行 |
| [procedural-cities 文献与技术笔记](https://github.com/phiresky/procedural-cities/blob/master/paper.md) | 介绍张量场到道路流线的转换，适合与原论文交叉阅读 | 仓库包含许可文件，但具体内容和各素材许可待核验；未复现 |

**工程复用门槛：** 先固定仓库提交版本，阅读 LICENSE、依赖和素材许可，保留必要版权声明；没有明确许可的代码只作为阅读线索，不直接复制。公开可访问、免费阅读和可自由商用是不同概念。论文、视频及书籍也不得默认可复制或再分发。

## 四、实操技巧与教学

| 资源 | 可学习内容 | 状态 |
|---|---|---|
| [SideFX：Houdini + Unreal 赛博朋克城市](https://www.sidefx.com/tutorials/procedural-cyberpunk-city-with-houdini-unreal/) | 程序化资产与引擎管线，适合视觉制作对照 | 官方教程介绍；软件、课程和素材条款分别确认 |
| [Epic PCG 城市与植被教程](https://dev.epicgames.com/community/learning/tutorials/EWR4/unreal-engine-master-ue5-pcg-procedural-vegetation-city-generation-tutorial-beginner-friendly) | UE PCG 场景布局与实例化 | 社区教程，版本适配待核验 |
| [Esri CGA 基础形状语法教程](https://content.esri.com/resources/cityengine/tutorial_6_basic_shape_grammar.pdf) | 从地块/形状出发，通过语法生成建筑 | 官方资料；产品与内容许可另查 |
| [Bilibili：Houdini 程序化未来城市](https://www.bilibili.com/video/BV17Y4y1T7tF) | 城市视觉制作案例线索 | 公开页面；转译或转载授权未知 |
| [Bilibili：Houdini × UE5 City Sample](https://www.bilibili.com/video/BV1JcPFz4EpA/) | 主干道路、分区、数据导入与大型场景工作流 | 依据视频介绍；课程及素材许可待确认 |
| [社区讨论：引导式城市布局](https://www.reddit.com/r/proceduralgeneration/comments/1qfxyi7/procedural_city_layout_generator/) | 作者讨论方向场和引导式路径生成；可用于发现作者后续工作 | 讨论非经验证教程；帖子中当时未公开源码 |

跨工具可迁移的实践：把道路布局、地块语义、建筑资产和渲染分别存储；每个阶段输出可视化中间结果；用稳定种子及局部 ID 避免微调时全城重排；大场景先用分块和实例化，再依据实测决定细节层级。上述是工程建议，并非声称视频逐项验证。

## 五、书籍

| 书籍 | 内容与适用性 | 获取 |
|---|---|---|
| [Procedural Content Generation in Games，Shaker、Togelius、Nelson，2016](https://www.pcgbook.com/) | 搜索式生成、噪声、agent、语法、评价；提供城市系统所需的通用方法框架 | 作者网站提供章节作者版 PDF；不代表任意再分发许可 |

本轮仅纳入已核对出版信息的一部，不能代表全部已出版书籍。城市专项书目、各版次和授权需进一步系统检索。

## 六、后续扩充与复核

1. 用 ACM Digital Library、IEEE Xplore、arXiv、Crossref 分别按 procedural city、urban layout、street network、parcel subdivision、shape grammar 和 terrain-aware road 检索；记录检索日期、式子、命中数、筛选标准、DOI 与去重结果，并沿综述做前向/后向引文追踪。
2. 逐个平台记录关键词、访问限制、作者原始链接与素材授权；X、Instagram、Telegram 登录或私有群内容需要实际访问后才能纳入。优先追溯作者原帖和官方代码。
3. 对候选仓库固定 commit，确认许可、依赖与输入数据，运行样例与测试，绘制调用链，记录实际结果及差异；本索引目前不构成完整逆向分析。
4. 对项目建立数据集与基准：固定种子、城市边界、坡地和水岸案例，测量上述几何、形态及耗时指标，保存图像及机器可读结果。

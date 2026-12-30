# PCG 城市空间：第二批资源与算法方案

检索日期：2026-11-10。补充 [首批资源索引](PCG_CITY_RESOURCE_INDEX.md) 和 [聚落研究](PROCEDURAL_SETTLEMENT_RESEARCH.md)。这是针对可公开检索资料的增量梳理，不是系统综述或所有资料的完整清单。论文以摘要、出版页或作者页面所述为基础；教程按页面描述索引，未完整观看；工程分析按仓库页面和使用指南，未运行或完成逐文件逆向。各链接可访问不代表可自由转载、修改或商用。

## 理论层：补充文献

| 主题与资料 | 提炼 | 对 WorldCraft 的用途 |
|---|---|---|
| [Procedural Modeling of Buildings，Müller 等，2006](https://doi.org/10.1145/1179352.1141931) | CGA 形状语法以分层规则生成建筑外壳与细部 | 由建筑基底、楼层、门窗、屋顶逐级展开，替代单一盒体；规则和资源分别版本化 |
| [StreetGen，2018 预印本](https://arxiv.org/abs/1801.05741) | 真实 GIS 数据上的道路拓扑、路面及街道设施统一建模 | 参考中心线到路口、路面、街道物件的语义链；用于真实数据导入而非直接创造城市历史 |
| [GlobalMapper，2023 预印本](https://arxiv.org/abs/2307.09693) | 在不规则道路所界定的街区内，按学习到的先验生成建筑布局 | 作为传统地块细分的对照路线；需数据、模型及许可核验 |
| [Proc-GS，2024 预印本](https://arxiv.org/abs/2412.07660) | 程序化建筑与 3D Gaussian Splatting 结合，利用共享基础资产 | 用于视觉表现路线比较；不能替代可编辑、可碰撞的建筑几何 |
| [Procedural city modeling，预印本](https://arxiv.org/abs/2507.18899) | 着眼于用地和建筑分布，以 agent 和环境交互为生成线索 | 为多用途发展模型提供研究方向；需读全文核验方法及数据 |
| [城市数字表达的程序化生成](https://link.springer.com/article/10.1007/s43762-026-00263-8) | CityEngine 与地理数据的道路、地块、建筑工作流 | 参考按阶段记录输入与输出、对网络和地块统计分布进行比较 |
| [约束驱动建筑填充](https://old.cescg.org/CESCG-2010/sites/ScharlJohannes/index.html) | 为地块从候选建筑中选择合适对象 | 为资产库引入占地、用途、退界与朝向匹配，而非纯随机挑选 |
| [IEEE Xplore：Handbook of Digital Games 中 PCG 章节](https://ieeexplore.ieee.org/document/6774651/) | 介绍 PCG 在游戏设计中的作用 | 补充通用概念；访问条件与许可以出版页为准 |

论文中的模型是不同假设下的构造方法；需要结合项目目标和数据独立测试，不能仅凭论文图示推断适用于当前代码。

## 算法层：三个可实施的实验

### A. 混合方向场和分级路网

1. 定义网格、径向、水岸切线等方向场；每个控制源保存中心、方向、影响范围与权重。方向应按无向轴线处理，避免 0° 与 180° 混合后抵消。
2. 由道路种子沿主方向和次方向逐步积分；先生成主路，再生成次路，保留每条路的层级、种子和控制场版本。
3. 对候选线逐段检查边界、禁建区、最大曲率、最小间距和交叉；在现有路网上吸附并拆边，再调用现有拓扑校验。区域重新生成时应保留或映射未变化的节点和地块 ID。
4. 验收：网格、径向、混合、水岸、空场五种固定种子；检查未拆分平面交叉、重复点、短边、连通性、闭合街区数量；保存方向场和拒绝原因可视化。方向场本身并不保证完整拓扑。

参考：[Chen 等](https://peterwonka.net/Publications/pdfs/2008.SG.Chen.InteractiveProceduralStreetModeling.pdf)、[MapGenerator 使用指南](https://github.com/ProbableTrain/MapGenerator/blob/master/docs/usageguide.md)。

### B. 临街地块生成

输入为街区边界、路幅与街区各边的道路关系。按临街边为候选入口，计算目标面宽及进深；对街区递归切割，并对每个结果验证有效面积、临路边长度和可退界建筑面积。多边形洞、尖角、凹边和退界失败要明确标记；无法形成合格地块时返回保留街区或失败结果，不假装成功。测试矩形、三角、窄条、凹多边形和含洞街区，面积误差按数值容差检查，地块间不得重叠。

### C. 面向地块的建筑语法

输入包含地块可建范围、街道方向、用途、限高和稳定种子；生成过程可拆成建筑占地 → 体量 → 楼层 → 沿街入口 → 立面与屋顶。先只实现住宅、商业两套小规则，确保占地落在合法区域；通过每个地块独立随机源保持局部修改稳定。输出保留语义与规则版本，网格与实例由渲染层消费。

## 工程层：新增项目及证据

| 仓库 | 已查阅的公开说明 | 许可及成熟度 |
|---|---|---|
| [ProbableTrain/MapGenerator](https://github.com/ProbableTrain/MapGenerator) · [操作指南](https://github.com/ProbableTrain/MapGenerator/blob/master/docs/usageguide.md) | 浏览器城市地图；指南描述先做水体，编辑网格/径向张量场，再分 main、major、minor 道路生成，最后填建筑。提供场元素大小和衰减控制、建筑及 SVG/STL 导出 | GitHub 检测到 LGPL-3.0 与 GPL-3.0 文件，具体适用范围须逐文件核对；未运行。操作说明不是源码级逆向 |
| [thepearson/procedural-city](https://github.com/thepearson/procedural-city) | 仓库说明是 Three.js + TypeScript 道路生成；描述队列式道路增长；源码目录有 core、shaders、utils | 仓库标注 MIT；未运行，未检查具体算法实现和依赖 |
| [neki-dev/gen-city](https://github.com/neki-dev/gen-city) | README 给出 City 配置、生成及分别读取道路和建筑的接口；适合研究数据与绘制分离 | 仓库标注 MIT；未运行，具体算法待源码核验 |
| [Godot Road Generator](https://github.com/TheDuckCow/godot-road-generator) | 侧重道路网格、路口与交通路径，可参考几何与交通语义分层 | 仓库标注 MIT，声明功能未完成；未运行，依赖和素材另查 |
| [Wayoung7/ProceduralCityGeneration](https://github.com/Wayoung7/ProceduralCityGeneration) | C++/SFML，README 描述项目仍集中于基础道路生成 | 仓库标注 MIT、开发中；未运行 |

这些项目可优先做进一步源码复核：记录 commit、调用入口、随机源、图结构、候选生成、约束、异常案例及测试结果。尤其 MapGenerator 采用的许可证不应简单视为与 MIT 等同；引入代码前需审阅许可证与分发方式。

## 实操层：新增教程与开发经验

| 来源 | 信息及适用范围 |
|---|---|
| [YouTube：Procedural City Generation: Houdini Engine and Unreal](https://www.youtube.com/watch?v=KMRtXnh1syQ) | 项目展示；页面列出使用的资产包，素材权利需单独核实 |
| [YouTube：Houdini Procedural City Generator](https://www.youtube.com/watch?v=BlduX70jZRU) | Houdini 城市生成展示；页面介绍将基础几何用于大范围城市、近景再细化 |
| [SideFX Houdini Foundations：Unreal 程序资产](https://media.sidefx.com/files/tutorials/foundations-procedural-assets-for-unreal/hfoundations_08_hengine_unreal.pdf) | 官方材料：节点网络和 Houdini Engine 资产管线；作为跨软件导出与参数设计参考 |
| [Esri CityEngine 资源入口](https://www.esri.com/en-us/arcgis/products/arcgis-cityengine/resources) | 官方教程、文档和 CGA 入口 |
| [Bilibili：Houdini 城市环境教程](https://www.bilibili.com/video/BV11EsyzLEny/) | 介绍提及 OSM、地形和实例化；课程完整性、作者与授权待核验 |
| [Bilibili：建筑生成程序化建模](https://www.bilibili.com/video/BV19c5AzJEFP/) | 建筑生成流程线索；转译、素材和许可待核验 |
| [作者社区贴：张量场城市地图](https://www.reddit.com/r/proceduralgeneration/comments/fk99ph) | 作者描述组合多个场产生局部网格与径向变化；可追溯到其项目，评论属于经验陈述 |
| [社区讨论：JS 城市地图](https://www.reddit.com/r/proceduralgeneration/comments/1tnvr7n/are_there_any_guides_for_how_i_could_create_a/) | 提到 BSP 地块细分和 MapGenerator；可作为进一步线索，意见未经实验验证 |

X、Instagram 和 Telegram 公开搜索未形成足够可靠的原创作者或可复核技术细节，因此没有加入未经确认的群组或账号。平台登录、索引和私有群限制意味着缺口仍在。

## 书籍补充

| 出版物 | 用途 | 获取情况 |
|---|---|---|
| [Procedural Generation in Game Design](https://www.routledge.com/ProceduralGeneration-in-Game-Design/Short-Adams/p/book/9781498799195)，Tanya Short、Tarn Adams 编，2017，A K Peters/CRC Press | 开发者案例、随机地图与复杂系统设计；适合生成流程与设计控制 | 出版社书页；电子书或纸本获取条件按出版方规定，全文并非默认免费 |
| [Procedural Content Generation in Games](https://www.pcgbook.com/)，Shaker、Togelius、Nelson，2016，Springer | 规则、噪声、搜索、生成与评价；作者版章节在线 | 作者网站提供 PDF；查看具体版权与使用条件 |

## 下一轮可复现检索记录模板

记录：数据库/平台、访问日期、完整检索式、筛选时间范围、原始结果数、去重依据（DOI、标题、作者）、纳入排除理由、原始链接、版权/许可、查阅层次（摘要/全文/源码/运行）、项目对应阶段。现有搜索未保存可复核的数据库全量命中数，因此不填估算值；后续需要逐库实施。

## 第三轮：模拟与真实地图管线补充

| 资源 | 用途和可访问性 | 证据与许可状态 |
|---|---|---|
| [utymap](https://github.com/reinterpretcat/utymap) | 将真实矢量地图数据转换为可配置的程序化世界，支持类似 CSS 的样式；适合对照 OSM 输入与渲染分层 | README 声明 Apache-2.0；真实地图及其他数据许可另查。只查 README，未运行 |
| [KotCity](https://github.com/kotcity/kotcity) | 城市模拟：分区、寻路、经济与可视化图层；可用于研究用地与行为反馈 | README 声明 Apache-2.0，部分图标另有来源；只查 README，未运行 |
| [CSUR](https://github.com/citiesskylines-csur/CSUR) | 模块化道路设施及资源生产管线；适合研究道路细节而非直接生成路网 | 许可文件与游戏相关资源需逐项核验；只查 README |
| [town-sim-py](https://github.com/AugmentedDesignLab/town-sim-py) | 城镇生长与路网模拟；README 披露多次输出可能影响道路数据 | 许可与实现待核验；未运行 |
| [ProcIsoCity](https://github.com/masterblaster1999/ProcIsoCity) | 城市模拟和版本化存档线索；可研究随机种子与增量状态的保存 | README 声明项目 MIT、raylib 另有许可；只查 README |
| [Model Synthesis 论文](https://graphics.stanford.edu/~pmerrell/thesis.pdf) | 从样例生成内容，可作为基于规则与基于样例生成的对照 | 作者机构 PDF；未完整精读，版权依原文 |
| [Neural Turtle Graphics 补充材料](https://research.nvidia.com/labs/toronto-ai/NTG/resources/supp.pdf) | 以道路布局生成结果为线索，进一步追踪论文及数据 | 此链接是补充材料，尚未核对正文和代码，不作为已验证可复现方案 |

在模拟与真实地图方向上，建议先区分三类输入：虚构生成参数、现实世界地理数据、运行中的行为模拟数据。三者可以共用空间表示，但真实性、更新频率和授权不相同。

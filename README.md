# VVV void q-weight 交互式可视化（L2 / L3）

参考静态图：`attachments/ppt/3d_q/falpha_L3_q1p25_qweight_exact_l5.png`

## 启动

常驻服务（推荐，独立于任何终端/会话）：

```bash
python web/serve_l3.py --port 8020        # 或双击 web/start_vvv_server.bat（无窗口）
# 浏览器打开 http://127.0.0.1:8020
```

- `serve_l3.py` 是多线程静态服务器，重复启动会检测到端口占用并静默退出
- 需要局域网访问时加 `--bind 0.0.0.0`
- 想在开机/登录时自动运行：把 `web/start_vvv_server.bat` 的快捷方式放进
  `shell:startup` 目录即可（或自行创建一个登录时运行的计划任务）

（必须用本地服务器打开；直接双击 index.html 会因浏览器 fetch 限制而报错。）

## 层级切换

- 右上角 **LEVEL · L2 / L3** 切换（首次切换按需加载数据，之后缓存即时切换）
- **L3**：粒子精确口径 — 39,919,352 个粒子在 ℓ = 5⟨ℓ⟩ = 0.02059 Mpc/h
  的粒子格点质量，r ≤ 1.2 R_void，N = 138,675
- **L2**：粒子精确口径 — 由 `qweight_L2_l5_server.py` 在 halo 服务器上
  按与 L3 相同的粒子格点配方生成（`fractal_v4_results/qweight_L2_l5.npz`），
  ℓ = 5⟨ℓ⟩ = 0.1619 Mpc/h，N = 292,504；q=1.25 时 N₅₀=19,057、N_eff=7,802
  （`export_l2_web.py` 在找不到精确 npz 时才会退回 128³ CIC 近似）
- 两层级共用同一套交互与渲染；相机、比例尺（L3 0.2 / L2 2 Mpc h⁻¹）、
  f(α) 范围与 q 区间随层级自动切换

## 交互

- **3D 视图**：左键拖动旋转 · 滚轮缩放 · 右键平移
  - 右上角预设：默认 / 正视 / 侧视 / 俯视，以及自动旋转开关
- **选择 q**：拖动 f(α) 曲线上的红点（自动投影到 5⟨ℓ⟩ 曲线）、下方 q 滑块、
  或直接点右上角读数输入数值（回车生效）
  - L3：q ∈ [0.25, 1.25]；L2：q ∈ [0.25, 1.50]（各自 5⟨ℓ⟩ 曲线的拟合区间）
- **q 自动扫描**：f(α) 卡片下方的「自动扫描」按钮 — q 从当前层级最小值
  缓慢扫到最大值（18 s），运行中显示「暂停」；手动拖滑块/曲线会自动停止
- 颜色 = log₁₀(wᵢ/w_max)，wᵢ = pᵢ^q / Σpⱼ^q；
  亮色格点承载 50% 的 q-权重（N₅₀ 随 q 变化），色标范围自适应实际选中权重
- **悬停拾取**：鼠标悬停在亮格上显示该格点的 (p, α_local, w)。
  α_local = ln(p_box) / ln(ℓ/L_box)，其中 p_box 为按全盒质量归一化的格点质量分数，
  L_box 为模拟盒等效边长（meta 的 `l_box`；球内质量占比为 `mass_frac`）。
  这是单尺度粗估计，个别极端格点的 α_local 可能落在拟合 f(α) 曲线之外
- **高斯光源 + 发光细丝（默认）**：亮格渲染为高斯光斑；每个亮格连到最近的
  3 个亮格（距离 ≤ 3ℓ），用 screen-space 粗线绘制（核心 + 外发光两层），
  端点颜色取两端 cividis 色的混合并按端点权重/距离衰减
  - 「细丝」开关；URL 参数选择变体：
    `?fil=thin`（细丝，默认）、`?fil=bow`（两端亮、中段暗）、
    `?fil=thick`（加粗）、`?fil=0`（关闭细丝）
- **体积模式**：右上角「体积」按钮切换 80³ 权重场的发射式光线步进渲染
  （可选，默认关闭；`?vol=1` 可直接以体积模式启动）
- 左下角比例尺随缩放实时变化（长度按层级切换）
- **全屏查看**：3D 面板右下角的放大图标 → 面板铺满整个窗口（Esc 或再次点击退出）
- URL：`?level=L2&fil=bow&vol=1` 可复现任意状态

## 数据与再生成

```bash
python export_l3_web.py     # L3 粒子精确格点（仓库根目录运行）
python export_l2_web.py     # L2 精确格点（优先读 qweight_L2_l5.npz）
```

L2 精确数据的生成（在 halo 服务器上）：

```bash
scp qweight_L2_l5_server.py halo:/home/luogan/VVV_pilot_analysis/code/
ssh halo 'cd /home/luogan/VVV_pilot_analysis/code && python3 qweight_L2_l5_server.py'
scp halo:/home/luogan/VVV_pilot_analysis/code/qweight_L2_l5.npz fractal_v4_results/
python export_l2_web.py
```

输出到 `web/l3_qweight/data/`：

- `L3_l5_cells.bin` / `L2_l5_cells.bin`：float32 交错 [x, y, z, p]，
  相对空洞中心的坐标，Σp = 1
- `meta.json` / `L2_meta.json`：几何（R_void、边界、FRH、比例尺、细丝半径）、
  f(α) 曲线（`curve_main` 为 5⟨ℓ⟩ 曲线，`curves` 为全部尺度曲线）、
  cividis LUT、q 区间、图表坐标范围、`l_box`（盒等效边长）与
  `mass_frac`（球内保留质量占比，用于 α_local）
- 曲线来源：`make_ppt_figs.load_curves()`（concave cubic 拟合）

## 实现要点

- q > 0 时 w = p^q 的排序与 p 相同 → 全局只排序一次；
  切换 q 仅需 O(N) 重算 N₅₀ 截断与颜色标度
- 每个格点在其自身 ℓ 立方体内随机抖动，打散规则网格的摩尔纹
- 亮格 = 自定义着色器 splat（核心圆点 + 高斯光晕双层）：
  **光斑尺寸随局部权重增大**（密集节点更大更亮、弱格更小），并带轻微的
  相机深度衰减（近亮远暗，Felix 式距离抑制的简化版）；另外加了很淡的暗角。
  渲染亮度按「N₅₀ × 平均色亮度」做全局增益归一（指数 0.70），使拖动 q 时
  整体亮度基本保持稳定（实测平均亮度差异 <3%），另有层级间 `display_gain`
  标定（L3 1.0 / L2 0.75）
- 相机轨道距离 = 4 × lim（L3 3.2 / L2 30），确保相机永远在数据盒外，
  避免近裁剪面挖空球壳、以及体积光线步进从盒子内部起算造成的偏色
- 细丝用 three.js r147 `LineSegments2` + `LineMaterial`（像素级线宽、抗锯齿），
  每条边细分为 6 段并带顶点色渐变；近邻搜索为均匀网格 + **K=2 近邻**，
  端点权重/距离决定亮度，thin/thick 带轻度端点增亮（节点处更亮），
  bow 变体则把中段压暗（注意：细丝是选中格点的空间邻接图，
  用于展示结构连接，不是物理相互作用）
- 颜色标度按当前选中权重的实际范围自适应（colorbar 同步显示范围）
- 正交相机 + 固定像素点径，避免规则格点在透视下的放射状汇聚伪影
- 体积渲染：Data3DTexture(RGBA8 80³/96³，L3/L2) + GLSL3 光线步进
  （96 步、抖动采样、发射-吸收模型）；颜色与透明度都加 γ（颜色 1.5、
  透明度 2.2），中等密度保持蓝灰、只有致密节点发黄——修掉了 L2 空洞壁
  在视线长路径上累积成黄色亮边的问题；纹理重建带 150 ms 拖尾节流
- 深色天文台风格 UI（参考 GLOBAÏA / NADC HyperMillennium）：近黑底、
  冰蓝强调色、等宽仪器读数、细线面板、角落刻度
- three.js r147 UMD 已放在 `vendor/`，离线可用

## 组会 intro deck（2026-12）

根路径打开默认显示 10 页全屏 intro（固定 1920×1080 舞台，整页缩放），
内容按 3Blue1Brown《分形并不一定自相似》整理：经典分形 → 维数推导 →
海岸线盒计数 → 统计自相似 → 多重分形过渡 → 进入 L2/L3。

- **导航**：←/→、空格、PageUp/PageDown、滚轮、触屏滑动；底部圆点跳页
- **进入可视化**：最后一页按钮 / Esc / 右上“跳过介绍”
- **URL 参数**：
  - `?intro=0` 直接进入 L2/L3（适合收藏为日常视图）
  - `?intro=1` 强制显示 intro
  - `?slide=N` 从第 N 页开始（1–10）
  - `?shot=1` 静态截图模式（立即显示所有元素、停掉 intro 动画）
- **文件**：`intro.css`、`intro.js`、`data/uk_coastline.{json,js}`
- **海岸线数据**：Natural Earth 10m coastline，大不列颠主岛（3707 点，
  equirectangular 投影归一化）；盒计数 `k = 3…8` 拟合斜率 **d = 1.217**
- intro 显示时 **暂停 Three.js 渲染循环**（`app.js animate()` 检查
  `#introDeck` 状态），进入 3D 后自动恢复；页头 `← 介绍` 可随时返回
- 无外部字体/依赖，离线与 GitHub Pages 均可用

## 后续可加

- 多尺度（ℓ = 6…15⟨ℓ⟩）切换
- 悬停拾取单格点的 (p, α_local, w)
- 站点式部署（把本目录作为静态站点上传即可）

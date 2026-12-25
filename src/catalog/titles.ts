export interface TitleSpec {
  readonly id: string;
  readonly priority: number;
  readonly title: string;
  readonly subsidy: number;
  readonly diagnosis: string;
  readonly isFailure: boolean;
}

export const FAILURE_TITLES: Readonly<Record<string, TitleSpec>> = {
  burst: {
    id: 'title_burst',
    priority: 1,
    title: '高压锅奇迹',
    subsidy: 10,
    diagnosis: '气压超过瓶身耐压极限！调低气压，或去工坊换更厚的瓶子。',
    isFailure: true,
  },
  bottle_split: {
    id: 'title_bottle_split',
    priority: 2,
    title: '买一送一（物理）',
    subsidy: 12,
    diagnosis: '胶带接缝扛不住超压冲击！退回安全气压或换一体高压舱。',
    isFailure: true,
  },
  reverse_record: {
    id: 'title_reverse_record',
    priority: 3,
    title: '反向破纪录',
    subsidy: 15,
    diagnosis: '箭体严重失稳往回飞了！先在工坊让黄圈(重心)站到蓝羽(风压)前面。',
    isFailure: true,
  },
  fin_snap: {
    id: 'title_fin_snap',
    priority: 4,
    title: '尾翼离家出走',
    subsidy: 12,
    diagnosis: '速度太猛把尾翼扯断了！换更结实的塑料翼，或改用收口喷嘴平滑加速。',
    isFailure: true,
  },
  dry_fart: {
    id: 'title_dry_fart',
    priority: 5,
    title: '放了个响屁',
    subsidy: 10,
    diagnosis: '光打气没装水，喷出去质量太小没反推！试试加 25%~40% 的水。',
    isFailure: true,
  },
  wet_shotput: {
    id: 'title_wet_shotput',
    priority: 6,
    title: '湿重铅球',
    subsidy: 10,
    diagnosis: '水装太满把压缩空气挤没了，又重又没劲！降到 30%~40% 水量试试。',
    isFailure: true,
  },
  sky_gyro: {
    id: 'title_sky_gyro',
    priority: 7,
    title: '空中陀螺仪',
    subsidy: 10,
    diagnosis: '重心落后于风压中心导致空中翻滚！加个头锥配重或装上尾翼。',
    isFailure: true,
  },
};

export interface DistanceTierTitle {
  readonly id: string;
  readonly minDistance: number;
  readonly title: string;
  readonly diagnosis: string;
}

export const DISTANCE_TIER_TITLES: readonly DistanceTierTitle[] = [
  {
    id: 'title_tier_god',
    minDistance: 550,
    title: '民间火箭之神',
    diagnosis: '越过 550m 郊区信号塔！气动与操控浑然天成，再试试逆风或极限冲榜吧。',
  },
  {
    id: 'title_tier_bridge',
    minDistance: 380,
    title: '跨河传奇',
    diagnosis: '飞跃跨河大桥！把握顶点窗口按 Space 触发 Perfect Deploy，配合 A/D 拉平直奔 550m。',
  },
  {
    id: 'title_tier_glider',
    minDistance: 220,
    title: '平流层滑翔手',
    diagnosis: '越过公园湖面！最高点后用 A/D 控制攻角在 8°~14° 避免失速，能滑得更远。',
  },
  {
    id: 'title_tier_agency',
    minDistance: 120,
    title: '小区航天局',
    diagnosis: '冲过社区小卖部！升级高压瓶身、轻木滑翔翼或空中操控模块以解锁滑翔潜能。',
  },
  {
    id: 'title_tier_newton',
    minDistance: 60,
    title: '牛顿点赞',
    diagnosis: '漂亮跃过教学楼围墙！继续优化水量与仰角，或换更大瓶身与低阻整流罩。',
  },
  {
    id: 'title_tier_scientist',
    minDistance: 25,
    title: '校园科学家',
    diagnosis: '稳稳飞过操场沙坑！现在攒经费换厚壁大瓶与橡胶塞喷嘴，射程将翻倍。',
  },
  {
    id: 'title_tier_rookie',
    minDistance: 0,
    title: '初出茅庐',
    diagnosis: '稳步起飞！调优仰角到 40°~50°、水量 30%~40%，或去工坊升级更强部件。',
  },
];

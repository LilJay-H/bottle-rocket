import type { MilestoneDef } from '../types/contracts';

export const MILESTONES: readonly MilestoneDef[] = [
  {
    id: 'ms_sandbox',
    distance: 25,
    name: '校操场沙坑',
    reward: 25,
    visualKind: 'sandbox',
  },
  {
    id: 'ms_wall',
    distance: 60,
    name: '教学楼围墙',
    reward: 45,
    visualKind: 'wall',
  },
  {
    id: 'ms_shop',
    distance: 120,
    name: '社区小卖部',
    reward: 75,
    visualKind: 'shop',
  },
  {
    id: 'ms_lake',
    distance: 220,
    name: '城市公园湖面',
    reward: 120,
    visualKind: 'lake',
  },
  {
    id: 'ms_bridge',
    distance: 380,
    name: '跨河大桥',
    reward: 190,
    visualKind: 'bridge',
  },
  {
    id: 'ms_tower',
    distance: 550,
    name: '郊区信号塔',
    reward: 300,
    visualKind: 'tower',
  },
];

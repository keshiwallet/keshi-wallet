import type { Phrasebook } from "./lang";

// Simplified Chinese for the notifications the background sends (1.0.7). Kept apart from the screens' phrasebook so
// the background carries only these few lines.
export const ZH_NOTIFY: Phrasebook = {
  exact: {
    "PRL received": "收到 PRL",
    "PRL arrived in your wallet.": "PRL 已到达你的钱包。",
    "PRL received on your mining address": "挖矿地址收到 PRL",
    "Your PRL arrived": "你的 PRL 已到账",
    "PearlBridge reports your PRL released on Pearl. Open Keshi, Bridge, to see it checked on Pearl.": "PearlBridge 报告你的 PRL 已在 Pearl 上释放。打开 Keshi 的跨链桥，查看在 Pearl 上的核实结果。",
    "Your WPEARL arrived": "你的 WPEARL 已到账",
    "PearlBridge reports your WPEARL issued on Ethereum. Open Keshi, Bridge, to see it checked on Ethereum.": "PearlBridge 报告你的 WPEARL 已在以太坊上发行。打开 Keshi 的跨链桥，查看在以太坊上的核实结果。",
    "Bridge: your PRL was sent back": "跨链桥：你的 PRL 已退回",
    "PearlBridge refunded a crossing. Open Keshi, Bridge, for the details.": "PearlBridge 已退回一笔跨链。打开 Keshi 的“跨链桥”查看详情。",
    "Bridge: a crossing did not go through": "跨链桥：一笔跨链未完成",
    "Open Keshi, Bridge, for the details.": "打开 Keshi 的“跨链桥”查看详情。",
    "Bridge: a crossing is held for review": "跨链桥：一笔跨链正在等待审核",
    "PearlBridge is holding a crossing for review. Keshi keeps watching it. Open Keshi, Bridge, for the details.": "PearlBridge 正在审核一笔跨链，Keshi 会继续跟进。打开 Keshi 的“跨链桥”查看详情。",
  },
  patterns: [
    ["+{} PRL arrived in your wallet.", "+{} PRL 已到达你的钱包。"],
    ["PRL arrived on {}.", "PRL 已到达 {}。"],
    ["+{} PRL arrived on {}.", "+{} PRL 已到达 {}。"],
    ["{} workers stopped mining", "{} 台矿机已停止挖矿"],
    ["{} stopped mining", "{} 已停止挖矿"],
    ["No work received for {} min or more. {} of {} worker{} still mining.", "已有 {1} 分钟或更久没有收到算力。{3} 台矿机中仍有 {2} 台在挖矿。"],
    ["{} workers run under their usual hashrate", "{} 台矿机的算力低于平时"],
    ["{} hashrate dropped", "{} 的算力下降"],
    ["{} now, usually {} between them. Still sending work.", "现在合计 {}，平时合计 {}。仍在提交算力。"],
    ["{} now, usually {}. Still sending work.", "现在 {}，平时 {}。仍在提交算力。"],
    ["Pearl is above {}", "Pearl 已高于 {}"],
    ["Pearl is below {}", "Pearl 已低于 {}"],
    ["Now {}. This alert is done: set a new one in Settings.", "现价 {}。此提醒已结束，可在“设置”中重新设定。"],
  ],
};

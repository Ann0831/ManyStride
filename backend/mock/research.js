// A second set of fictional conversations for the research walkthrough.
// Numbers and figures are fixtures. All commands are display-only.
import { readFileSync } from "node:fs";

export const examples = [
  [
    "凝態物理研究",
    "石墨烯的狄拉克錐",
    "分析單層石墨烯在 K 點附近的能帶，先從無能隙的情況開始。",
    "已建立 **K 點低能模型**。當兩個子晶格等價時，導帶和價帶在狄拉克點相接。",
  ],
  [
    "LLM Fine-tuning",
    "LoRA 微調與模型評估",
    "用材料科學論文微調 8B 模型，從摘要抽取材料名稱、能隙與單位。",
    "已整理 **8,000 篇摘要**。基礎模型的 Micro-F1 為 **78.6%**，兩組 LoRA 權重已備妥。",
  ],
  [
    "機器人視覺",
    "雙目相機與光達融合",
    "比較 12 段室內導航軌跡，找出定位誤差最大的路段。",
    "融合光達後，平均軌跡誤差由 **8.6 cm** 降至 **3.1 cm**。最大偏差出現在玻璃走廊。",
    {
      progress: "正在對齊相機與光達時間戳記，重建 **12 段室內軌跡**。",
      command: "python evaluate_trajectory.py --sequences 12",
      duration: 41000,
    },
  ],
  [
    "電波天文觀測",
    "脈衝星訊號搜尋",
    "疊加去色散後的觀測訊號，找出最明顯的週期。",
    "候選訊號的週期為 **33.5 ms**。已排除已知的窄頻干擾，並輸出摺疊脈衝輪廓。",
    {
      progress: "已排除窄頻干擾，正在搜尋 **1,024 個頻道** 中的週期訊號。",
      command: "python search_pulsars.py --channels 1024",
      duration: 45000,
    },
  ],
  [
    "量子光學",
    "雙光子干涉",
    "從符合計數估算雙光子干涉的可見度。",
    "零延遲附近的符合計數降至背景的 **3.6%**，干涉可見度為 **96.4%**。",
    {
      progress: "正在擬合 **81 個延遲點** 的符合計數，估算干涉谷的寬度。",
      command: "python fit_hom.py --points 81",
      duration: 48500,
    },
  ],
  [
    "氣候模擬",
    "西北太平洋海溫異常",
    "比較夏季海表溫度與過去三十年的平均值。",
    "黑潮延伸區的夏季平均海溫比基準期高 **1.2 °C**，異常最明顯的月份為八月。",
    {
      progress: "正在比對 **30 年** 的衛星觀測，繪製海表溫度異常分布圖。",
      command: "python sea_temperature.py --baseline 1991:2020",
      duration: 52000,
    },
  ],
  [
    "晶片設計",
    "RISC-V 核心時序分析",
    "找出五級管線的關鍵路徑，驗證優化後的時序。",
    "乘法器加入管線暫存器後，**500 MHz** 下的最差時序裕量提高至 **+0.16 ns**。",
    {
      progress:
        "正在檢查 **500 MHz** 下的時序，追蹤乘法器到寫回階段的關鍵路徑。",
      command: "sta -exit timing.tcl",
      duration: 56500,
    },
  ],
  [
    "太空任務規劃",
    "火星轉移軌道",
    "找出速度增量最低的地球至火星轉移軌道。",
    "已從 **18,240 條軌道** 選出三組候選方案。最低能量方案的飛行時間為 **258 天**。",
    {
      progress:
        "正在掃描 **18,240 組** 發射與抵達日期，比較各條軌道的速度增量。",
      command: "python lambert.py --target mars --grid 120x152",
      duration: 63000,
    },
  ],
  [
    "凝態物理研究",
    "二維 Hubbard 模型",
    "比較不同交互作用下的雙佔據率。",
    "完成 **6 × 6 晶格** 的參數掃描。固定半填充，整理不同溫度下的雙佔據率。",
  ],
  [
    "凝態物理研究",
    "費米面與摻雜濃度",
    "把不同化學勢的費米面疊在一起。",
    "已疊合五組等能線，並標出第一布里淵區的高對稱點。",
  ],
  [
    "凝態物理研究",
    "拓撲相變與陳數",
    "檢查陳數的數值收斂。",
    "已將動量網格加密至 **256 × 256**，並標出能隙閉合附近需加密的區域。",
  ],
  [
    "LLM Fine-tuning",
    "材料文獻資料集",
    "檢查訓練集和驗證集是否有重複文獻。",
    "以 DOI 和摘要內容去重，保留 **7,200 篇訓練資料**及 **800 篇驗證資料**。",
  ],
  [
    "LLM Fine-tuning",
    "量化與推論延遲",
    "比較兩種精度下的推論延遲。",
    "相同批次下，4-bit 量化模型的峰值顯存從 **16.4 GB** 降至 **6.2 GB**。",
  ],
  [
    "LLM Fine-tuning",
    "錯誤案例分析",
    "分類抽取失敗的例子。",
    "主要錯誤為 **單位轉換** 和材料別名混淆，已整理為下輪標註清單。",
  ],
  [
    "機器人視覺",
    "相機外參校正",
    "檢查重投影誤差。",
    "已完成兩組相機校正，平均重投影誤差為 0.31 像素。",
  ],
  [
    "電波天文觀測",
    "頻譜干擾遮罩",
    "標記窄頻訊號。",
    "已產生觀測頻帶的干擾遮罩，保留 96.2% 的頻道。",
  ],
  [
    "量子光學",
    "光子計數器校正",
    "估算暗計數率。",
    "已校正兩個探測器的暗計數率。",
  ],
  [
    "氣候模擬",
    "衛星資料品質",
    "檢查缺測值。",
    "已標記雲層遮蔽造成的缺測格點。",
  ],
  [
    "晶片設計",
    "指令集驗證",
    "測試整數指令。",
    "RV32I 的 **48 組測試** 全數通過。",
  ],
  [
    "太空任務規劃",
    "行星星曆",
    "對齊兩組星曆。",
    "已將地球與火星的位置轉換到同一日心座標系。",
  ],
];

const physics = String.raw`
### 低能有效模型
以 $\mathbf q=\mathbf k-\mathbf K$ 表示相對於 K 點的波向量，兩個子晶格的位能分別設為 $+\Delta$ 與 $-\Delta$。

\[
H(\mathbf q)=\begin{pmatrix}
\Delta & \hbar v_F(q_x-iq_y) \\
\hbar v_F(q_x+iq_y)&-\Delta
\end{pmatrix}
\]

對角化後，兩條能帶的色散關係為

\[
\boxed{E_{\pm}(\mathbf q)=\pm\sqrt{(\hbar v_F|\mathbf q|)^2+\Delta^2}}
\]

在 $\Delta=0$ 時，能量隨 $|\mathbf q|$ 線性變化。可加入非零的質量項，觀察兩條能帶如何分離。`;
const tuning = `
### 微調設定
| 項目 | 實驗 A | 實驗 B |
| --- | --- | --- |
| LoRA rank | 16 | 32 |
| 學習率 | 0.0002 | 0.0002 |
| 訓練步數 | 2,400 | 2,400 |
| 檢查點間隔 | 100 步 | 100 步 |

兩組使用相同的 **7,200 篇訓練摘要**。另外保留 **800 篇驗證摘要**，以實體類型和文字範圍完全吻合作為正確抽取的條件。`;
export const details = [physics, tuning];

function figure(name, alt) {
  const data = readFileSync(new URL(name, import.meta.url)).toString("base64");
  return "\n\n![" + alt + "](data:image/png;base64," + data + ")";
}

export function researchTask(thread, text) {
  if (thread.name === examples[0][1] && /能帶|能隙|狄拉克|40|色散/.test(text)) {
    return {
      progress: "設定子晶格位能，計算 K 點附近的本徵值。",
      command: "python dispersion.py --delta-mev 0 40 --grid 512",
      duration: 24000,
      result:
        "**能隙從 0 變為 80 meV**。在 K 點，導帶底和價帶頂分別為 +40 和 −40 meV。",
      detail: () =>
        String.raw`
\[
E_g=E_+(0)-E_-(0)=2|\Delta|=80\,\mathrm{meV}
\]
左圖為加入質量項後的三維色散。右圖的虛線是原本的無能隙模型。` +
        figure("dirac.png", "石墨烯能帶與能隙"),
    };
  }
  if (
    thread.name === examples[1][1] &&
    /rank|LoRA|評估|驗證|比較/i.test(text)
  ) {
    return {
      progress: "檢查驗證集與兩組 LoRA 權重，確認評估設定一致。",
      command: "python check_dataset.py --split validation",
      duration: 8000,
      approval: {
        command: "python evaluate.py --ranks 16 32 --device cuda:0",
        reason:
          "允許使用 GPU 評估兩組 LoRA 權重，並將比較圖存入 reports 資料夾嗎？",
      },
      result:
        "**Rank 32** 的 Micro-F1 為 **91.8%**，高於 Rank 16 的 89.4%。建議採用第 1,800 步的權重。",
      detail: () =>
        "\n\n在同一批 800 篇驗證摘要上，Rank 32 相較基礎模型提升 **13.2 個百分點**。第 1,800 步的驗證損失最低，為 **0.340**。" +
        figure("lora.png", "LoRA 驗證損失及實體抽取成績"),
    };
  }
}

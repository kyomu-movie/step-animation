# 段階型フローダイアグラムのモーション規則

## 固定設定

```json
{
  "coordinateSystem": "normalized-1000",
  "safeArea": {
    "platform": "YouTube",
    "allSidesPercent": 5,
    "contentMustRemainInside": true
  },
  "title": {
    "align": "center",
    "minimumSurroundingMarginPercent": 3
  },
  "labels": {
    "fontSize": 30,
    "horizontalAlign": "center-to-icon-actual-bounds",
    "multiLineVerticalAlign": "row-bottom",
    "singleLineVerticalAlign": "two-line-label-center"
  },
  "arrows": {
    "length": 60,
    "strokeWidth": 8,
    "head": "triangle",
    "strokeLinecap": "butt",
    "direction": "right"
  },
  "timing": {
    "completeByMs": 10000,
    "holdUntilMs": 16000
  }
}
```

## 運用ルール

- タイトルは最初に短くフェード表示して、視線の起点を作る。
- 各段階では、アイコンと対応テキストを同時に表示する。
- 段階間の矢印は、前の段階を読める状態にしてから描画する。
- 読み順に沿って、次に見るべき要素へ自然に視線が移るタイミングを選ぶ。

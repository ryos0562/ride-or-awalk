// Rough IC-card fares (yen) by operator and distance. Only good enough to rank candidates:
// the personal version replaces them with real fares from NAVITIME, the contest version with ODPT fare data.
// Each table: [upper bound in km, fare]. Beyond the last row the last fare is used.

type Table = Array<[number, number]>;

const GENERIC_PRIVATE: Table = [[3, 150], [7, 180], [11, 220], [15, 260], [20, 300], [25, 350], [30, 400], [40, 480], [50, 570], [999, 700]];

const TABLES: Record<string, Table> = {
  "JR東日本": [[3, 160], [6, 180], [10, 220], [15, 260], [20, 330], [25, 420], [30, 500], [35, 580], [40, 660], [50, 840], [60, 1010], [70, 1170], [80, 1340], [999, 1690]],
  "東京メトロ": [[6, 180], [11, 210], [19, 260], [27, 300], [999, 330]],
  "都営": [[4, 180], [9, 220], [15, 280], [21, 330], [27, 380], [999, 430]],
  "京急": [[3, 150], [7, 190], [11, 230], [15, 280], [20, 320], [25, 360], [30, 420], [40, 520], [999, 600]],
  "りんかい線": [[3, 210], [7, 280], [11, 340], [999, 390]],
  "東京モノレール": [[2, 160], [5, 230], [10, 340], [999, 500]],
  "株式会社ゆりかもめ": [[2, 190], [5, 260], [9, 330], [999, 390]],
  "横浜市交通局": [[3, 210], [7, 250], [11, 290], [15, 340], [999, 380]],
  "首都圏新都市鉄道": [[3, 170], [6, 220], [10, 280], [15, 340], [20, 420], [30, 530], [999, 700]],
};

/** Discount when transferring between these two operators without leaving the gates. */
const TRANSFER_DISCOUNT: Record<string, number> = {
  "東京メトロ|都営": 70,
  "都営|東京メトロ": 70,
};

export function runFare(operator: string, km: number): number {
  const table = TABLES[operator] ?? GENERIC_PRIVATE;
  for (const [upTo, fare] of table) {
    if (km <= upTo) return fare;
  }
  return table[table.length - 1][1];
}

export function transferDiscount(fromOp: string, toOp: string): number {
  return TRANSFER_DISCOUNT[`${fromOp}|${toOp}`] ?? 0;
}

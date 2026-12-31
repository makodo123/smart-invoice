import { PrizeType } from '../types';

/** 財政部統一發票說明（應備文件、期限與規定） */
export const OFFICIAL_CLAIM_INFO_URL = 'https://invoice.etax.nat.gov.tw/';

export interface NetPrize {
  gross: number;
  /** 所得稅：獎金超過 5,000 元扣 20% */
  incomeTax: number;
  /** 印花稅：五獎（1,000 元）以上與 500 元以上的雲端發票專屬獎扣 0.4%；設定自動匯款領獎的免繳 */
  stampTax: number;
  net: number;
}

/** 預估實拿金額（例如頭獎 20 萬實拿 159,200 元）；實際以領獎時為準 */
export const estimateNetPrize = (gross: number): NetPrize => {
  const incomeTax = gross > 5000 ? Math.round(gross * 0.2) : 0;
  const stampTax = gross >= 500 ? Math.round(gross * 0.004) : 0;
  return { gross, incomeTax, stampTax, net: gross - incomeTax - stampTax };
};

/** 財金資訊公司受財政部委託代發獎金的公告：各獎項的領獎據點與清冊 */
export const OFFICIAL_CLAIM_PLACES_URL = 'https://www.fisc.com.tw/TC/News/Content?CAID=8c3e35f6-30d4-4a87-9c16-da80241c1be1&CTID=4f6dccd9-fccd-4ebb-b2ee-2e925bf4fe0f';

/**
 * 依獎項分成三級（以官方公告為準，2026/12/31 核對）：
 * store 超商等商店也能領；credit 信用合作社與農漁會信用部也能領；bank 只能到指定的金融機構
 */
export type ClaimLevel = 'store' | 'credit' | 'bank';

export const claimLevel = (type: PrizeType): ClaimLevel => {
  switch (type) {
    case PrizeType.Fifth:
    case PrizeType.Sixth:
    case PrizeType.CloudEightHundred:
    case PrizeType.CloudFiveHundred:
      return 'store';
    case PrizeType.Second:
    case PrizeType.Third:
    case PrizeType.Fourth:
    case PrizeType.CloudTwoThousand:
      return 'credit';
    default:
      return 'bank';
  }
};

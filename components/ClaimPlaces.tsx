import React from 'react';
import { PrizeType } from '../types';
import { claimLevel, ClaimLevel, OFFICIAL_CLAIM_PLACES_URL } from '../utils/prize';

const LINK_CLASS = 'inline-block py-1.5 text-indigo-600 underline';

const mapUrl = (query: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;

const LEVELS: Record<ClaimLevel, { prizes: string; places: string; map: string }> = {
  store: {
    prizes: '五獎、六獎、雲端八百元與五百元獎',
    places: '統一超商、全家、萊爾富、OK、全聯、美廉社都能領。每天 9 點起到打烊、最晚 23 點可以領現金；第一銀行、彰化銀行也可以。',
    map: '便利商店',
  },
  credit: {
    prizes: '二獎到四獎、雲端兩千元獎',
    places: '到第一銀行、彰化銀行、全國農業金庫，或有代發獎金的信用合作社、農漁會信用部；超商不能領。',
    map: '第一銀行',
  },
  bank: {
    prizes: '特別獎、特獎、頭獎、雲端百萬元獎',
    places: '只能到第一銀行、彰化銀行、全國農業金庫、金門信用合作社、連江縣農會信用部，請在營業時間前往。',
    map: '第一銀行',
  },
};

/** 依獎項說明去哪裡領獎；有多種獎項時分開列出 */
const ClaimPlaces: React.FC<{ types: PrizeType[] }> = ({ types }) => {
  const levels = (['bank', 'credit', 'store'] as const).filter(level => types.some(type => claimLevel(type) === level));
  const maps = [...new Set(levels.map(level => LEVELS[level].map))];
  return (
    <div className="space-y-1">
      {levels.map(level => (
        <p key={level}>
          {levels.length > 1 ? <span className="font-bold">{LEVELS[level].prizes}：</span> : '・'}
          {LEVELS[level].places}
        </p>
      ))}
      <p className="flex flex-wrap gap-x-4">
        {maps.map(query => (
          <a key={query} href={mapUrl(query)} target="_blank" rel="noreferrer" className={LINK_CLASS}>用地圖找附近的{query} ↗</a>
        ))}
        <a href={OFFICIAL_CLAIM_PLACES_URL} target="_blank" rel="noreferrer" className={LINK_CLASS}>官方據點清單 ↗</a>
      </p>
    </div>
  );
};

export default ClaimPlaces;

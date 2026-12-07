const PLAN = /^(Claude|ChatGPT|Grok|Gemini)\s+(Pro|Plus|Max|Super|Ultra|Advanced|Team|Business)(?:\s*(\d+\s*(?:X|刀|美元)))?(?![a-z])/i;

export function productFamilyTitle(title: string, family?: readonly string[]): string {
  if (!family || family.length < 2) return title;
  const titles = [...new Set(family.map((name) => name.trim()).filter(Boolean))];
  if (titles.length < 2) return title;

  const plans = titles.map((name) => name.match(PLAN));
  const first = plans[0];
  if (first && plans.every((plan) => plan?.[1].toLowerCase() === first[1].toLowerCase())) {
    const tiers = [...new Set(plans.map((plan) => {
      const [, , tier, tierSize] = plan!;
      return tier[0].toUpperCase() + tier.slice(1).toLowerCase()
        + (tierSize ? ' ' + tierSize.replace(/\s+/g, '').toUpperCase() : '');
    }))];
    if (tiers.length > 1) {
      const delivery = titles.every((name) => name.includes('成品')) ? '成品'
        : titles.every((name) => /iOS\s*(?:官方)?\s*充值/i.test(name)) ? 'iOS 充值'
        : titles.every((name) => name.includes('卡充')) ? '卡充'
        : '多规格';
      return `${first[1]} ${tiers.join('/')} ${delivery}`;
    }
  }

  const brand = titles[0].match(/^(Claude|ChatGPT|Grok|Gemini)\s+/i)?.[1];
  if (brand && titles.every((name) => name.toLowerCase().startsWith(brand.toLowerCase() + ' '))) {
    const variants = titles.map((name) => name.slice(brand.length).trim());
    const commonSuffix = variants.every((name) => name.endsWith('验证服务')) ? '验证服务' : '';
    if (commonSuffix) return `${brand} ${variants.map((name) => name.slice(0, -commonSuffix.length).trim()).join('/')} ${commonSuffix}`;
  }
  const labels = [...new Set(titles.map((name) => name.split(/[｜|【]/, 1)[0].trim()))];
  const joined = labels.join(' / ');
  return labels.length > 1 && joined.length <= 56
    ? joined
    : `${labels[0]} · ${family.length} 种规格`;
}

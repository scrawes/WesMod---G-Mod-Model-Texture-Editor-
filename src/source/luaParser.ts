import { AddonExportConfig } from '../types/gmod';

export interface ParsedLuaInfo {
  displayName?: string;
  modelPath?: string;
  handsPath?: string;
  workshopId?: string;
  bodygroupOverrides: { index: number; value: number }[];
  skinOverride?: number;
  modelScale?: number;
  darkrpTeam?: string;
  darkrpJobName?: string;
  darkrpCommand?: string;
  darkrpSalary?: number;
  darkrpCategory?: string;
  darkrpDescription?: string;
  darkrpWeapons?: string;
  rawLuaSnippets: string[];
}

export function parseGModLuaFiles(luaTexts: { name: string; content: string }[]): ParsedLuaInfo {
  const result: ParsedLuaInfo = {
    bodygroupOverrides: [],
    rawLuaSnippets: [],
  };

  for (const file of luaTexts) {
    const text = file.content;
    result.rawLuaSnippets.push(`-- ${file.name}\n${text.trim()}`);

    // player_manager.AddValidModel("Name", "models/...")
    const validModelMatch = text.match(
      /player_manager\.AddValidModel\s*\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["']\s*\)/i
    );
    if (validModelMatch) {
      result.displayName = validModelMatch[1];
      result.modelPath = validModelMatch[2].replace(/\\/g, '/');
    }

    // player_manager.AddValidHands("Name", "models/...")
    const handsMatch = text.match(
      /player_manager\.AddValidHands\s*\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["']/i
    );
    if (handsMatch) {
      result.handsPath = handsMatch[2].replace(/\\/g, '/');
    }

    // resource.AddWorkshop("123456")
    const wsMatch = text.match(/resource\.AddWorkshop\s*\(\s*["'](\d+)["']\s*\)/i);
    if (wsMatch) {
      result.workshopId = wsMatch[1];
    }

    // SetBodygroup(idx, val)
    const bgRegex = /:?SetBodygroup\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)/gi;
    let bgm: RegExpExecArray | null;
    while ((bgm = bgRegex.exec(text)) !== null) {
      result.bodygroupOverrides.push({
        index: parseInt(bgm[1], 10),
        value: parseInt(bgm[2], 10),
      });
    }

    // SetSkin(n)
    const skinMatch = text.match(/:?SetSkin\s*\(\s*(\d+)\s*\)/i);
    if (skinMatch) {
      result.skinOverride = parseInt(skinMatch[1], 10);
    }

    // SetModelScale(n)
    const scaleMatch = text.match(/:?SetModelScale\s*\(\s*([0-9.]+)/i);
    if (scaleMatch) {
      result.modelScale = parseFloat(scaleMatch[1]);
    }

    // DarkRP.createJob("Name", { ... })
    const jobMatch = text.match(/(TEAM_[A-Z0-9_]+)\s*=\s*DarkRP\.createJob\s*\(\s*["']([^"']+)["']/i);
    if (jobMatch) {
      result.darkrpTeam = jobMatch[1];
      result.darkrpJobName = jobMatch[2];
    }

    const cmdMatch = text.match(/command\s*=\s*["']([^"']+)["']/i);
    if (cmdMatch) result.darkrpCommand = cmdMatch[1];

    const salMatch = text.match(/salary\s*=\s*(\d+)/i);
    if (salMatch) result.darkrpSalary = parseInt(salMatch[1], 10);

    const catMatch = text.match(/category\s*=\s*["']([^"']+)["']/i);
    if (catMatch) result.darkrpCategory = catMatch[1];

    const descMatch = text.match(/description\s*=\s*(?:\[\[([\s\S]*?)\]\]|["']([^"']+)["'])/i);
    if (descMatch) result.darkrpDescription = (descMatch[1] ?? descMatch[2] ?? '').trim();

    const wepMatch = text.match(/weapons\s*=\s*\{([^}]*)\}/i);
    if (wepMatch) {
      const weps = Array.from(wepMatch[1].matchAll(/["']([^"']+)["']/g)).map((m) => m[1]);
      if (weps.length > 0) result.darkrpWeapons = weps.join(', ');
    }
  }

  return result;
}

export function applyParsedLuaToConfig(
  prev: AddonExportConfig,
  parsed: ParsedLuaInfo
): AddonExportConfig {
  const next = { ...prev };
  if (parsed.displayName) {
    next.displayName = parsed.displayName;
    next.addonTitle = `${parsed.displayName} Addon Paketi`;
  }
  if (parsed.modelPath) {
    const clean = parsed.modelPath.replace(/^models\//i, '');
    const parts = clean.split('/');
    const file = parts.pop() || next.modelId;
    next.modelId = file.replace(/\.mdl$/i, '');
    if (parts.length > 0) {
      next.modelNamespace = parts.join('/');
    }
  }
  if (parsed.handsPath) next.cArmsModel = parsed.handsPath;
  if (parsed.workshopId) {
    next.workshopId = parsed.workshopId;
    next.fastDlMode = 'workshop';
  }
  if (parsed.modelScale && parsed.modelScale >= 0.6 && parsed.modelScale <= 1.3) {
    next.hogwartsModelScale = parsed.modelScale;
  }
  if (parsed.darkrpTeam) next.darkrpTeam = parsed.darkrpTeam;
  if (parsed.darkrpJobName) next.darkrpJobName = parsed.darkrpJobName;
  if (parsed.darkrpCommand) next.darkrpCommand = parsed.darkrpCommand;
  if (parsed.darkrpSalary !== undefined) next.darkrpSalary = parsed.darkrpSalary;
  if (parsed.darkrpCategory) next.darkrpCategory = parsed.darkrpCategory;
  if (parsed.darkrpDescription) next.darkrpDescription = parsed.darkrpDescription;
  if (parsed.darkrpWeapons) next.darkrpWeapons = parsed.darkrpWeapons;
  if (parsed.rawLuaSnippets.length > 0) {
    next.importedLuaSnippets = parsed.rawLuaSnippets;
  }
  return next;
}

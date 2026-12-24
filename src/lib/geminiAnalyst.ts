import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { IpoDetailBundle } from '../types/ipo.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 10000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface DrhpAnalysisOutput {
  executiveSummary: string;
  businessModelBreakdown: string;
  extractedFinancialHighlights: Array<{ metric: string; value: string; sourceEvidence: string }>;
  keyRisksIdentified: Array<{ riskTitle: string; severity: string; evidence: string }>;
  relatedPartyAndGovernanceFlags: string[];
  valuationAssessment: string;
  inconsistenciesOrMissingData: string[];
  beginnerTwoMinuteTakeaway: string;
  evidenceCitations: string[];
}

async function generateJsonWithFallback(
  ai: GoogleGenAI,
  prompt: string,
  responseSchema: Record<string, unknown>,
): Promise<string> {
  const models = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;
  let lastErr: unknown;
  for (const model of models) {
    try {
      const config: Record<string, unknown> = {
        responseMimeType: 'application/json',
        responseSchema,
      };
      if (model === 'gemini-4-hydrogen') {
        config['thinkingConfig'] = { thinkingLevel: ThinkingLevel.LOW };
      }
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config,
      });
      const text = (response.text ?? '{}').trim();
      if (text) return text;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Gemini request failed.');
}

export async function analyzeDrhpWithGemini(
  companyName: string,
  documentText: string,
  existingRecord?: IpoDetailBundle | null,
): Promise<DrhpAnalysisOutput> {
  const ai = getAiClient();

  const contextBlock = existingRecord
    ? `\nVerified Database Context for ${existingRecord.summary.companyName} (${existingRecord.summary.symbol}):\n- Board: ${existingRecord.summary.boardType}, Sector: ${existingRecord.summary.sector}\n- Deterministic Score: ${existingRecord.summary.overallScore ?? 'Provisional'}/100 (Coverage: ${existingRecord.summary.dataCoveragePct}%)\n- P/E: ${existingRecord.summary.peRatio ?? 'Not Disclosed'}, ROE: ${existingRecord.summary.roePct ?? 'N/A'}%, Debt/Equity: ${existingRecord.summary.debtToEquity ?? 'N/A'}\n- Known Missing Data: ${existingRecord.missingDataFlags.join('; ') || 'None'}\n- Financials: ${JSON.stringify(existingRecord.financialHistory)}\n`
    : '';

  const prompt = `You are a SEBI-registered style Indian Equity Research Analyst.
Analyze the following DRHP / RHP / prospectus excerpt for "${companyName}".
CRITICAL RULES:
1. NEVER invent, fabricate, or guess any financial numbers, GMP values, or subscription figures that are not explicitly present in the provided text or verified database context.
2. If a metric is missing from the text, explicitly list it under "inconsistenciesOrMissingData".
3. Do NOT override or recalculate the deterministic 15-category score; reference evidence strictly.
4. Explain complex terms simply so a first-time Indian stock investor can understand.

${contextBlock}
Provided Document Excerpt:
"""
${documentText.slice(0, 22000)}
"""`;

  const text = await generateJsonWithFallback(ai, prompt, {
    type: Type.OBJECT,
    properties: {
      executiveSummary: { type: Type.STRING },
      businessModelBreakdown: { type: Type.STRING },
      extractedFinancialHighlights: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            metric: { type: Type.STRING },
            value: { type: Type.STRING },
            sourceEvidence: { type: Type.STRING },
          },
          required: ['metric', 'value', 'sourceEvidence'],
        },
      },
      keyRisksIdentified: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            riskTitle: { type: Type.STRING },
            severity: { type: Type.STRING },
            evidence: { type: Type.STRING },
          },
          required: ['riskTitle', 'severity', 'evidence'],
        },
      },
      relatedPartyAndGovernanceFlags: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      valuationAssessment: { type: Type.STRING },
      inconsistenciesOrMissingData: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      beginnerTwoMinuteTakeaway: { type: Type.STRING },
      evidenceCitations: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
    },
    required: [
      'executiveSummary',
      'businessModelBreakdown',
      'extractedFinancialHighlights',
      'keyRisksIdentified',
      'relatedPartyAndGovernanceFlags',
      'valuationAssessment',
      'inconsistenciesOrMissingData',
      'beginnerTwoMinuteTakeaway',
      'evidenceCitations',
    ],
  });

  return JSON.parse(text) as DrhpAnalysisOutput;
}

export async function askAnalystAboutIpo(
  ipo: IpoDetailBundle,
  question: string,
): Promise<{ answer: string; citations: string[] }> {
  const ai = getAiClient();

  const prompt = `You are an Indian IPO Equity Research Analyst answering a user's question about ${ipo.summary.companyName} (${ipo.summary.symbol}).
STRICT GROUNDING RULES:
- Base every number and claim strictly on the verified JSON record below.
- Never fabricate missing data or guarantee listing returns.
- Explain any financial term in plain English alongside the data.
- Clearly separate factual disclosures from analytical interpretation.

Verified IPO Data:
${JSON.stringify({
  summary: ipo.summary,
  categoryScores: ipo.categoryScores,
  financialHistory: ipo.financialHistory,
  competitors: ipo.competitors,
  fundUtilization: ipo.fundUtilization,
  risks: ipo.risks,
  promoterDetails: ipo.promoterDetails,
  missingDataFlags: ipo.missingDataFlags,
})}

User Question: ${question}`;

  const text = await generateJsonWithFallback(ai, prompt, {
    type: Type.OBJECT,
    properties: {
      answer: { type: Type.STRING },
      citations: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
    },
    required: ['answer', 'citations'],
  });

  return JSON.parse(text) as { answer: string; citations: string[] };
}

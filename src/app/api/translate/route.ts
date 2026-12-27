import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';
import { getAuthenticatedUser } from '@/lib/auth';
import { MAX_COVER_CAPTION_LENGTH, PERMISSIONS, hasPermission } from '@/lib/db/schema';
import { i18n, isSupportedLocale, getTranslationLanguageName } from '@/i18n-config';
import { getDictionaryClient } from '@/dictionaries/client';

const MAX_TITLE_LENGTH = 500;
const MAX_SUBTITLE_LENGTH = 1000;
const MAX_HTML_LENGTH = 150000;

const extractSection = (
  text: string,
  sectionMarker: string,
  nextMarkers?: string | string[]
) => {
  const startIndex = text.indexOf(sectionMarker);
  if (startIndex === -1) return '';
  const start = startIndex + sectionMarker.length;
  const markers = !nextMarkers
    ? []
    : Array.isArray(nextMarkers)
      ? nextMarkers
      : [nextMarkers];
  let end = text.length;
  for (const marker of markers) {
    const idx = text.indexOf(marker, start);
    if (idx !== -1 && idx < end) {
      end = idx;
    }
  }
  return text.substring(start, end).trim();
};

export async function POST(req: Request) {
  const authMessages = getDictionaryClient(i18n.defaultLocale).translateApi;
  let messages = authMessages;

  try {
    const { user, permissions } = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: authMessages.unauthorized }, { status: 401 });
    }
    if (!hasPermission(permissions, PERMISSIONS.AI_TRANSLATE)) {
      return NextResponse.json({ error: authMessages.forbidden }, { status: 403 });
    }

    const { title, subtitle, coverImageCaption, htmlContent, targetLanguage } = await req.json();
    const targetDict = getDictionaryClient(
      isSupportedLocale(targetLanguage) ? targetLanguage : i18n.defaultLocale
    );
    messages = targetDict.translateApi;

    const normalizedCoverCaption =
      typeof coverImageCaption === 'string' ? coverImageCaption : '';
    const hasCoverCaption = normalizedCoverCaption.trim().length > 0;

    if (!title && !subtitle && !hasCoverCaption && !htmlContent) {
      return NextResponse.json({ error: messages.missingContent }, { status: 400 });
    }

    if (!isSupportedLocale(targetLanguage)) {
      return NextResponse.json({ error: messages.invalidLanguage }, { status: 400 });
    }

    if (
      (title && typeof title === 'string' && title.length > MAX_TITLE_LENGTH) ||
      (subtitle && typeof subtitle === 'string' && subtitle.length > MAX_SUBTITLE_LENGTH) ||
      normalizedCoverCaption.length > MAX_COVER_CAPTION_LENGTH ||
      (htmlContent && typeof htmlContent === 'string' && htmlContent.length > MAX_HTML_LENGTH)
    ) {
      return NextResponse.json({ error: messages.payloadTooLarge }, { status: 413 });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error('[Translate API] Missing GEMINI_API_KEY environment variable');
      return NextResponse.json({ error: messages.serviceUnavailable }, { status: 500 });
    }

    const ai = new GoogleGenAI({ apiKey });
    const langName = getTranslationLanguageName(targetLanguage);
    const coverCaptionPromptSection = hasCoverCaption
      ? '\n---COVER_CAPTION---\n[translated cover image caption here]'
      : '';

    const systemPrompt = `You are an expert translator specialized in literary and journalistic articles. Translate the user's text to ${langName}. The user will provide their content with separators.
CRITICAL: You MUST preserve ALL HTML tags, inline styles (such as style="text-align: justify;"), classes, ids, and attributes EXACTLY as they appear. Do not remove or alter any HTML formatting or style attributes.
You MUST return the translated content using the EXACT SAME separators:
---TITLE---
[translated title here]
---SUBTITLE---
[translated subtitle here]${coverCaptionPromptSection}
---HTMLCONTENT---
[translated html content here, keep all HTML tags and style attributes exactly as they are]`;

    const coverCaptionPayloadSection = hasCoverCaption
      ? `\n---COVER_CAPTION---\n${normalizedCoverCaption}`
      : '';
    const payload = `---TITLE---\n${title || ''}\n---SUBTITLE---\n${subtitle || ''}${coverCaptionPayloadSection}\n---HTMLCONTENT---\n${htmlContent || ''}`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: payload,
      config: {
        systemInstruction: systemPrompt,
        temperature: 0.2,
      }
    });

    const translatedText = response.text || '';
    const translatedCoverCaption = hasCoverCaption
      ? extractSection(translatedText, '---COVER_CAPTION---', '---HTMLCONTENT---')
      : '';

    if (hasCoverCaption) {
      if (!translatedCoverCaption) {
        return NextResponse.json({ error: messages.translateFailed }, { status: 502 });
      }
      if (translatedCoverCaption.length > MAX_COVER_CAPTION_LENGTH) {
        return NextResponse.json(
          { error: targetDict.articleEditor.coverCaptionTooLong },
          { status: 422 }
        );
      }
    }

    // Parse the separator-based format
    return NextResponse.json({
      title: extractSection(translatedText, '---TITLE---', '---SUBTITLE---'),
      subtitle: extractSection(
        translatedText,
        '---SUBTITLE---',
        hasCoverCaption ? ['---COVER_CAPTION---', '---HTMLCONTENT---'] : '---HTMLCONTENT---'
      ),
      coverImageCaption: translatedCoverCaption,
      htmlContent: extractSection(translatedText, '---HTMLCONTENT---'),
    });
  } catch (error: unknown) {
    console.error('Translation error:', error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    const errorStatus = (error && typeof error === 'object' && 'status' in error && typeof (error as { status?: unknown }).status === 'number') 
      ? (error as { status: number }).status 
      : null;
    const isRateLimit = errorStatus === 429 || errorMessage.includes('429') || errorMessage.includes('Quota exceeded');
    const isOverloaded = errorStatus === 503 || errorMessage.includes('503') || errorMessage.includes('UNAVAILABLE') || errorMessage.includes('high demand');
    return NextResponse.json(
      { error: messages.translateFailed },
      { status: isRateLimit ? 429 : (isOverloaded ? 503 : 500) }
    );
  }
}

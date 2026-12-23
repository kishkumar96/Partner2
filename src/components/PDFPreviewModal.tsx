'use client';

import type { ReportGuide } from '@/utils/reportGuide';
import GuideSections from './ReportGuideSections';
import { knownNumber, knownTotal, pdfFigure, totalRowLabel } from '@/utils/lossFigures';
import { useEffect, forwardRef } from 'react';
import { currencyStatement, useDisplayCurrency } from '@/utils/displayCurrency';
import { X, Download, RefreshCw } from 'lucide-react';
import {
  PDF_TEMPLATE_CONFIG,
  getPdfContentWidthMm,
  getPdfKeyFigureIconLayout,
} from './pdfTemplateConfig';

const PDF_TEXT_PRIMARY = 'rgb(2, 64, 116)';
const PDF_TEXT_MUTED = 'rgb(84, 84, 84)';
const PDF_TEXT_ACCENT = 'rgb(0, 70, 173)';

interface PDFPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDownload: () => Promise<void>;
  children: React.ReactNode;
  title?: string;
  isGenerating?: boolean;
}

export default function PDFPreviewModal({
  isOpen,
  onClose,
  onDownload,
  children,
  title = 'PDF Preview',
  isGenerating = false,
}: PDFPreviewModalProps) {
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center"
      style={{ background: 'rgba(0, 0, 0, 0.85)' }}
      onClick={onClose}
    >
      <div
        className="flex flex-col w-full h-full max-w-[900px] max-h-[95vh] bg-slate-900 rounded-lg shadow-2xl m-4"
        onClick={e => e.stopPropagation()}
      >
        {/* Toolbar */}
        <div className="flex items-center justify-between px-6 py-4 bg-slate-800 border-b border-slate-700 rounded-t-lg">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold text-white">{title}</h2>
            {isGenerating && (
              <span className="text-sm text-slate-400 flex items-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin" />
                Generating...
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onDownload}
              disabled={isGenerating}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-gradient-to-br from-red-500 to-rose-600 rounded-lg border border-red-400/30 hover:scale-105 transition-transform disabled:opacity-50 disabled:cursor-not-allowed"
              title="Download PDF"
            >
              <Download className="w-4 h-4" />
              Download PDF
            </button>
            <button
              onClick={onClose}
              className="inline-flex items-center justify-center w-9 h-9 text-slate-400 hover:text-white hover:bg-slate-700 rounded-lg transition-colors"
              title="Close preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Preview Area */}
        <div className="flex-1 overflow-auto bg-slate-800 p-8">
          <div className="mx-auto" style={{ maxWidth: `${PDF_TEMPLATE_CONFIG.page.widthMm}mm` }}>
            <div
              className="shadow-2xl"
              style={{
                width: `${PDF_TEMPLATE_CONFIG.page.widthMm}mm`,
              }}
            >
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// PDF Template component that renders as HTML matching jsPDF layout exactly
interface PDFTemplateProps {
  countryHeaderSrc?: string;
  countryFlagSrc?: string;
  templatePage1Src?: string;
  templatePage2Src?: string;
  tableFooterBannerSrc?: string;
  reportDate: string;
  fullCountryName: string;
  cycloneEventName: string;
  mapImageUrl?: string;
  /** The scenario the map shows and its depth colours; the captured map carries neither */
  mapKey?: { caption: string; legend: Array<{ label: string; color: string }> };
  /** Where the loss tables came from */
  sourceNote?: string;
  keyFigures: Array<{
    label: string;
    value: string;
    icon?: string;
  }>;
  impactBySector: any[];
  nationalSummary: any[];
  formatNumber: (n: number) => string;
  formatCurrency: (n: number) => string;
  personIconSrc?: string;
  buildingIconSrc?: string;
  situationNarrative?: string;
  /** The assessment's own line under the map (what it is shaded by); the generic caption otherwise */
  mapCaption?: string;
  /** The assessment's last page: what the figures mean, what stands out, the map key, method and limits */
  explanation?: {
    definitions: ReadonlyArray<{ label: string; meaning: string }>;
    interpretation: string[];
    mapKey: string[];
    methodRows: Array<{ label: string; value: string }>;
    limitations: readonly string[];
    about: string;
    /** "Reading this report": what it is, what it leaves out, a glossary and a contact (TC18) */
    guide?: ReportGuide;
  };
  qrCodeSrc?: string;
}

export const PDFTemplate = forwardRef<HTMLDivElement, PDFTemplateProps>(
  (
    {
      countryHeaderSrc,
      countryFlagSrc,
      templatePage1Src,
      templatePage2Src,
      tableFooterBannerSrc,
      reportDate,
      fullCountryName,
      cycloneEventName,
      sourceNote,
      mapImageUrl,
      mapKey,
      keyFigures,
      impactBySector,
      nationalSummary,
      formatNumber,
      formatCurrency,
      personIconSrc,
      buildingIconSrc,
      situationNarrative,
      mapCaption,
      explanation,
      qrCodeSrc,
    },
    ref
  ) => {
    const displayCurrency = useDisplayCurrency();
    const useTemplate = Boolean(templatePage1Src);
    // A sector name can wrap to multiple lines. Keep this deliberately
    // conservative so that every row, the source note and the artwork below
    // it have room on an A4 page. Additional rows become continuation pages
    // rather than being clipped by the fixed-height page canvas.
    const sectorRowsPerPage = 16;
    const sectorRows = impactBySector ?? [];
    const sectorPages: any[][] = sectorRows.length
      ? Array.from({ length: Math.ceil(sectorRows.length / sectorRowsPerPage) }, (_, index) =>
          sectorRows.slice(index * sectorRowsPerPage, (index + 1) * sectorRowsPerPage)
        )
      : [[]];

    return (
      <div
        ref={ref}
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: `${PDF_TEMPLATE_CONFIG.page.previewGapMm}mm`,
        }}
      >
        {/* ═══════════════════════════════════════════════════════════ */}
        {/* PAGE 1 - OVERVIEW */}
        {/* ═══════════════════════════════════════════════════════════ */}
        <div
          className="relative bg-white"
          style={{
            width: `${PDF_TEMPLATE_CONFIG.page.widthMm}mm`,
            height: `${PDF_TEMPLATE_CONFIG.page.heightMm}mm`,
            fontFamily: 'Helvetica, Arial, sans-serif',
            boxShadow: '0 18px 40px rgba(15, 23, 42, 0.18)',
            overflow: 'hidden',
          }}
        >
          {/* Template background (if available) */}
          {useTemplate && templatePage1Src && (
            <img
              src={templatePage1Src}
              alt="Template"
              className="absolute inset-0 w-full h-full pointer-events-none"
              style={{
                zIndex: 0,
                width: `${PDF_TEMPLATE_CONFIG.page.widthMm}mm`,
                height: `${PDF_TEMPLATE_CONFIG.page.heightMm}mm`,
              }}
            />
          )}

          {/* Content layer */}
          <div className="relative" style={{ zIndex: 1 }}>
            {/* Country Header */}
            {countryHeaderSrc && (
              <div
                className="absolute"
                style={{
                  top: 0,
                  left: 0,
                  width: `${PDF_TEMPLATE_CONFIG.page.widthMm}mm`,
                  height: `${PDF_TEMPLATE_CONFIG.template.headerHeightMm}mm`,
                  overflow: 'hidden',
                  background: 'white',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <img
                  src={countryHeaderSrc}
                  alt="Country Header"
                  className="w-full h-full object-contain"
                />
              </div>
            )}

            {/* Light blue banner section with flag - exactly matching jsPDF layout */}
            <div
              className="absolute"
              style={{
                top: `${PDF_TEMPLATE_CONFIG.template.headerBanner.topMm}mm`,
                left: 0,
                width: `${PDF_TEMPLATE_CONFIG.page.widthMm}mm`,
                background: 'rgb(236, 248, 252)',
                height: `${PDF_TEMPLATE_CONFIG.template.headerBanner.heightMm}mm`,
                /*borderBottom: '0.9pt solid rgb(0, 124, 224)',*/
              }}
            >
              {/* Flag with white background to cover any underlying lines */}
              {countryFlagSrc && (
                <div
                  className="absolute"
                  style={{
                    left: '8mm',
                    top: '6mm',
                    width: '26mm',
                    height: '12mm',
                  }}
                >
                  {/* White background rectangle behind flag */}
                  <div className="absolute inset-0" style={{ background: 'white', zIndex: 1 }} />
                  <img
                    src={countryFlagSrc}
                    alt="Country Flag"
                    className="absolute inset-0 w-full h-full object-cover"
                    style={{ zIndex: 2 }}
                  />
                </div>
              )}

              {/* Report info text */}
              <div
                className="absolute"
                style={{
                  top: '2.5mm',
                  right: '12mm',
                  fontSize: '8.5pt',
                  lineHeight: '1.15',
                }}
              >
                <div className="text-right" style={{ color: 'rgb(2, 64, 116)' }}>
                  {PDF_TEMPLATE_CONFIG.labels.reportPrefix} {reportDate}
                </div>
                <div
                  className="text-right"
                  style={{ color: 'rgb(2, 64, 116)', marginTop: '0.4mm' }}
                >
                  {PDF_TEMPLATE_CONFIG.labels.branding}
                </div>
              </div>
            </div>

            {/* Map section - positioned to match template slot (y = 47mm, h = 96mm) */}
            {mapImageUrl && (
              <div
                className="absolute"
                style={{
                  top: `${PDF_TEMPLATE_CONFIG.map.slot.y}mm`,
                  left: `${PDF_TEMPLATE_CONFIG.map.slot.x}mm`,
                  width: `${PDF_TEMPLATE_CONFIG.map.slot.w}mm`,
                  height: `${PDF_TEMPLATE_CONFIG.map.slot.h}mm`,
                  background: 'rgb(236, 248, 252)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexDirection: 'column',
                }}
              >
                <div
                  style={{
                    width: '100%',
                    // the key's two lines come out of the picture, so the slot keeps its size
                    height: `${PDF_TEMPLATE_CONFIG.map.imageHeightMm - (mapKey ? 8 : 0)}mm`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <img
                    src={mapImageUrl}
                    alt="Map snapshot"
                    style={{
                      maxWidth: '100%',
                      maxHeight: '100%',
                      objectFit: 'contain',
                    }}
                  />
                </div>
                <div
                  style={{
                    width: '100%',
                    height: `${PDF_TEMPLATE_CONFIG.map.captionHeightMm}mm`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: PDF_TEXT_PRIMARY,
                    fontSize: '8pt',
                    textAlign: 'center',
                    padding: `0 ${PDF_TEMPLATE_CONFIG.map.captionPaddingXmm}mm`,
                  }}
                >
                  {mapCaption ?? PDF_TEMPLATE_CONFIG.map.captionText}
                </div>
                {mapKey && (
                  <div
                    style={{
                      height: '8mm',
                      color: PDF_TEXT_PRIMARY,
                      fontSize: '7pt',
                      textAlign: 'center',
                      lineHeight: '4mm',
                    }}
                  >
                    <div>{mapKey.caption}</div>
                    {mapKey.legend.length > 0 && (
                      <div style={{ display: 'flex', justifyContent: 'center', gap: '3mm' }}>
                        <span>Flood depth (no colour: none modelled):</span>
                        {mapKey.legend.map(item => (
                          <span key={item.label} style={{ display: 'inline-flex', gap: '1mm' }}>
                            <span
                              style={{
                                width: '3mm',
                                height: '3mm',
                                marginTop: '0.5mm',
                                background: item.color,
                              }}
                            />
                            {item.label}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {useTemplate && (
              <div
                className="absolute"
                style={{
                  top: `${PDF_TEMPLATE_CONFIG.template.keyFiguresTitleTopMm}mm`,
                  left: `${PDF_TEMPLATE_CONFIG.template.keyFiguresTitleLeftMm}mm`,
                  width: `${PDF_TEMPLATE_CONFIG.template.keyFiguresTitleWidthMm}mm`,
                  textAlign: 'center',
                  color: 'rgb(0, 124, 224)',
                  fontSize: '16pt',
                  fontWeight: 'bold',
                  letterSpacing: '0.4px',
                }}
              >
                {PDF_TEMPLATE_CONFIG.labels.keyFiguresTitle}
              </div>
            )}

            {/* When using template: Position key figures exactly on template boxes */}
            {useTemplate &&
              keyFigures.slice(0, 6).map((fig, idx) => {
                const box = PDF_TEMPLATE_CONFIG.keyFigures.boxes[idx];
                const iconMap = [
                  personIconSrc,
                  undefined,
                  buildingIconSrc,
                  undefined,
                  undefined,
                  undefined,
                ];
                const iconSrc = iconMap[idx];
                const iconLayout = getPdfKeyFigureIconLayout(idx);

                return (
                  <div
                    key={idx}
                    className="absolute"
                    style={{
                      left: `${box.x}mm`,
                      top: `${box.y}mm`,
                      width: `${box.w}mm`,
                      height: `${box.h}mm`,
                      position: 'absolute',
                    }}
                  >
                    {iconSrc && (
                      <img
                        src={iconSrc}
                        alt=""
                        style={{
                          width: `${iconLayout.iconSizeMm}mm`,
                          height: `${iconLayout.iconSizeMm}mm`,
                          marginBottom: `${iconLayout.previewMarginBottomMm}mm`,
                          marginTop: `${iconLayout.previewMarginTopMm}mm`,
                        }}
                      />
                    )}
                    <div
                      style={{
                        position: 'absolute',
                        top: `${iconLayout.previewValueTopMm}mm`,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        color: 'white',
                        fontSize: '15pt',
                        fontWeight: 'bold',
                        textAlign: 'center',
                        width: '100%',
                        padding: '0 1.5mm',
                        lineHeight: '1',
                      }}
                    >
                      {fig.value}
                    </div>
                    <div
                      style={{
                        position: 'absolute',
                        top: `${iconLayout.previewLabelTopMm}mm`,
                        left: '50%',
                        transform: 'translateX(-50%)',
                        color: 'white',
                        fontSize: '8pt',
                        textAlign: 'center',
                        textTransform: 'uppercase',
                        lineHeight: '1.15',
                        width: '100%',
                        padding: '0 2mm',
                      }}
                    >
                      {fig.label}
                    </div>
                  </div>
                );
              })}

            {/* When NOT using template: Show traditional layout */}
            {!useTemplate && (
              <>
                {/* Key Figures Section */}
                <div style={{ marginTop: '15mm', padding: '0 12mm' }}>
                  <h1
                    className="text-center font-bold"
                    style={{
                      color: 'rgb(0, 124, 224)',
                      fontSize: '16pt',
                      marginBottom: '8mm',
                    }}
                  >
                    {PDF_TEMPLATE_CONFIG.labels.keyFiguresTitle}
                  </h1>

                  {/* Key figures grid - 3 columns x 2 rows */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, 1fr)',
                      gap: '4mm',
                      marginBottom: '10mm',
                    }}
                  >
                    {keyFigures.slice(0, 6).map((fig, idx) => (
                      <div
                        key={idx}
                        style={{
                          background: 'rgb(240, 246, 252)',
                          borderLeft: '3mm solid rgb(243, 154, 34)',
                          borderRadius: '2mm',
                          padding: '8mm 4mm',
                          textAlign: 'center',
                        }}
                      >
                        <div
                          style={{
                            color: PDF_TEXT_PRIMARY,
                            fontSize: '13pt',
                            fontWeight: 'bold',
                            marginBottom: '2mm',
                          }}
                        >
                          {fig.value}
                        </div>
                        <div
                          style={{
                            color: PDF_TEXT_MUTED,
                            fontSize: '6.5pt',
                            textTransform: 'uppercase',
                            letterSpacing: '0.3px',
                          }}
                        >
                          {fig.label}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* Situation Overview - positioned after key figures */}
            {situationNarrative && (
              <div
                className="absolute"
                style={{
                  top: useTemplate ? `${PDF_TEMPLATE_CONFIG.template.situationTopMm}mm` : '100mm',
                  left: `${PDF_TEMPLATE_CONFIG.page.horizontalMarginMm}mm`,
                  // Reserve the QR slot and the footer. This report has a fixed
                  // A4 artboard, so unconstrained prose used to run underneath
                  // those elements and disappear at the page boundary.
                  right: useTemplate ? '40mm' : `${PDF_TEMPLATE_CONFIG.page.horizontalMarginMm}mm`,
                  maxHeight: useTemplate ? '35mm' : '150mm',
                  // The page capture draws text lower than the layout does, so a box that fits its
                  // text exactly cuts the last line in half: leave slack below it
                  paddingBottom: '5mm',
                  overflow: 'hidden',
                }}
              >
                <h2
                  style={{
                    color: PDF_TEXT_ACCENT,
                    fontSize: '13pt',
                    fontWeight: 'bold',
                    // The template slot is 35mm: a wider gap clipped the narrative's last line
                    marginBottom: useTemplate ? '2mm' : '6mm',
                  }}
                >
                  {PDF_TEMPLATE_CONFIG.labels.situationOverviewTitle}
                </h2>
                <p
                  style={{
                    color: PDF_TEXT_PRIMARY,
                    // The slot holds about 5 lines at 9.5pt; a longer overview (partial figures) keeps 8.5pt
                    fontSize: useTemplate
                      ? situationNarrative.length <= 380
                        ? '9.5pt'
                        : '8.5pt'
                      : '11pt',
                    lineHeight: useTemplate ? '1.35' : '1.5',
                    // No line clamp here: the page capture drew a clamped paragraph with its last
                    // line cut in half. The slot above bounds the height.
                    margin: 0,
                  }}
                >
                  {situationNarrative}
                </p>
              </div>
            )}

            {qrCodeSrc && (
              <div
                className="absolute"
                style={{
                  left: useTemplate ? `${PDF_TEMPLATE_CONFIG.template.qrSlot.x}mm` : '176mm',
                  top: useTemplate ? `${PDF_TEMPLATE_CONFIG.template.qrSlot.y}mm` : '260mm',
                  width: `${PDF_TEMPLATE_CONFIG.template.qrSlot.size}mm`,
                  height: `${PDF_TEMPLATE_CONFIG.template.qrSlot.size}mm`,
                  background: 'white',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '1mm',
                }}
              >
                <img
                  src={qrCodeSrc}
                  alt="Dashboard QR code"
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                  }}
                />
              </div>
            )}
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════ */}
        {/* PAGE 2 - SECTOR ANALYSIS TABLE */}
        {/* ═══════════════════════════════════════════════════════════ */}
        {sectorPages.map((pageRows, pageIndex) => {
          const isLastSectorPage = pageIndex === sectorPages.length - 1;
          return (
            <div
              key={`sector-page-${pageIndex}`}
              className="relative bg-white"
              style={{
                width: `${PDF_TEMPLATE_CONFIG.page.widthMm}mm`,
                height: `${PDF_TEMPLATE_CONFIG.page.heightMm}mm`,
                fontFamily: 'Helvetica, Arial, sans-serif',
                pageBreakBefore: 'always',
                boxShadow: '0 18px 40px rgba(15, 23, 42, 0.18)',
                overflow: 'hidden',
              }}
            >
              {/* Page 2 Template Background */}
              {templatePage2Src && (
                <img
                  src={templatePage2Src}
                  alt="Page 2 template"
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: `${PDF_TEMPLATE_CONFIG.page.widthMm}mm`,
                    height: `${PDF_TEMPLATE_CONFIG.page.heightMm}mm`,
                    objectFit: 'cover',
                    zIndex: 0,
                  }}
                />
              )}

              {/* Content container */}
              <div style={{ position: 'relative', zIndex: 1 }}>
                {/* Table title */}
                <h1
                  style={{
                    position: 'absolute',
                    top: `${PDF_TEMPLATE_CONFIG.template.page2TitleTopMm}mm`,
                    left: 0,
                    width: `${PDF_TEMPLATE_CONFIG.page.widthMm}mm`,
                    textAlign: 'center',
                    fontSize: '15pt',
                    fontWeight: 'bold',
                    color: PDF_TEXT_ACCENT,
                  }}
                >
                  {PDF_TEMPLATE_CONFIG.labels.sectorAnalysisTitle}
                  {sectorPages.length > 1 ? ` · ${pageIndex + 1}/${sectorPages.length}` : ''}
                </h1>

                {/* Table */}
                <div
                  style={{
                    position: 'absolute',
                    top: `${PDF_TEMPLATE_CONFIG.template.page2TableTopMm}mm`,
                    left: `${PDF_TEMPLATE_CONFIG.page.horizontalMarginMm}mm`,
                    right: `${PDF_TEMPLATE_CONFIG.page.horizontalMarginMm}mm`,
                  }}
                >
                  <table
                    style={{
                      width: '100%',
                      borderCollapse: 'collapse',
                      backgroundColor: 'white',
                    }}
                  >
                    {/* Table header */}
                    <thead>
                      <tr>
                        <th
                          style={{
                            backgroundColor: 'rgb(0, 70, 173)',
                            color: 'white',
                            padding: '4mm 2mm',
                            fontSize: '10.5pt',
                            fontWeight: 'bold',
                            textAlign: 'left',
                            border: 'none',
                          }}
                        >
                          Sector
                        </th>
                        <th
                          style={{
                            backgroundColor: 'rgb(0, 70, 173)',
                            color: 'white',
                            padding: '4mm 2mm',
                            fontSize: '10.5pt',
                            fontWeight: 'bold',
                            textAlign: 'left',
                            borderLeft: '0.35mm solid rgb(98, 211, 241)',
                          }}
                        >
                          Exposed
                          <br />
                          Buildings
                        </th>
                        <th
                          style={{
                            backgroundColor: 'rgb(0, 70, 173)',
                            color: 'white',
                            padding: '4mm 2mm',
                            fontSize: '10.5pt',
                            fontWeight: 'bold',
                            textAlign: 'left',
                            borderLeft: '0.35mm solid rgb(98, 211, 241)',
                          }}
                        >
                          Modelled Damaged
                          <br />
                          Buildings
                        </th>
                        <th
                          style={{
                            backgroundColor: 'rgb(0, 70, 173)',
                            color: 'white',
                            padding: '4mm 2mm',
                            fontSize: '10.5pt',
                            fontWeight: 'bold',
                            textAlign: 'left',
                            borderLeft: '0.35mm solid rgb(98, 211, 241)',
                          }}
                        >
                          Est. Building
                          <br />
                          Loss ({displayCurrency.code})
                        </th>
                        <th
                          style={{
                            backgroundColor: 'rgb(0, 70, 173)',
                            color: 'white',
                            padding: '4mm 2mm',
                            fontSize: '10.5pt',
                            fontWeight: 'bold',
                            textAlign: 'left',
                            borderLeft: '0.35mm solid rgb(98, 211, 241)',
                          }}
                        >
                          Est. Total Loss
                          <br />({displayCurrency.code})
                        </th>
                      </tr>
                    </thead>
                    {/* Table body */}
                    <tbody>
                      {pageRows.length > 0 ? (
                        pageRows.map((row: any, idx: number) => (
                          <tr key={idx}>
                            <td
                              style={{
                                backgroundColor: 'rgb(241, 248, 252)',
                                color: PDF_TEXT_PRIMARY,
                                padding: '2mm 2mm',
                                fontSize: '7pt',
                                borderTop: '0.35mm solid rgb(98, 211, 241)',
                              }}
                            >
                              {row.Sector || '—'}
                            </td>
                            <td
                              style={{
                                backgroundColor: 'rgb(241, 248, 252)',
                                color: PDF_TEXT_PRIMARY,
                                padding: '2mm 2mm',
                                fontSize: '7pt',
                                borderTop: '0.35mm solid rgb(98, 211, 241)',
                                borderLeft: '0.35mm solid rgb(98, 211, 241)',
                              }}
                            >
                              {pdfFigure(knownNumber(row.Number_Exposed_Buildings), formatNumber)}
                            </td>
                            <td
                              style={{
                                backgroundColor: 'rgb(241, 248, 252)',
                                color: PDF_TEXT_PRIMARY,
                                padding: '2mm 2mm',
                                fontSize: '7pt',
                                borderTop: '0.35mm solid rgb(98, 211, 241)',
                                borderLeft: '0.35mm solid rgb(98, 211, 241)',
                              }}
                            >
                              {pdfFigure(knownNumber(row.Number_Damaged_Buildings), formatNumber)}
                            </td>
                            <td
                              style={{
                                backgroundColor: 'rgb(241, 248, 252)',
                                color: PDF_TEXT_PRIMARY,
                                padding: '2mm 2mm',
                                fontSize: '7pt',
                                borderTop: '0.35mm solid rgb(98, 211, 241)',
                                borderLeft: '0.35mm solid rgb(98, 211, 241)',
                              }}
                            >
                              {pdfFigure(knownNumber(row.Building_Loss), formatCurrency)}
                            </td>
                            <td
                              style={{
                                backgroundColor: 'rgb(241, 248, 252)',
                                color: PDF_TEXT_PRIMARY,
                                padding: '2mm 2mm',
                                fontSize: '7pt',
                                borderTop: '0.35mm solid rgb(98, 211, 241)',
                                borderLeft: '0.35mm solid rgb(98, 211, 241)',
                              }}
                            >
                              {pdfFigure(knownNumber(row.Total_Loss), formatCurrency)}
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td
                            colSpan={5}
                            style={{
                              padding: '10mm',
                              textAlign: 'center',
                              color: PDF_TEXT_MUTED,
                              fontSize: '10pt',
                            }}
                          >
                            No sector data available
                          </td>
                        </tr>
                      )}
                      {/* Total row */}
                      {isLastSectorPage && sectorRows.length > 0 && (
                        <tr>
                          <td
                            style={{
                              backgroundColor: 'rgb(157, 211, 231)',
                              color: PDF_TEXT_PRIMARY,
                              padding: '2mm 2mm',
                              fontSize: '7pt',
                              fontWeight: 'bold',
                              borderTop: '0.35mm solid rgb(98, 211, 241)',
                            }}
                          >
                            {totalRowLabel(sectorRows)}
                          </td>
                          <td
                            style={{
                              backgroundColor: 'rgb(157, 211, 231)',
                              borderTop: '0.35mm solid rgb(98, 211, 241)',
                              borderLeft: '0.35mm solid rgb(98, 211, 241)',
                            }}
                          ></td>
                          <td
                            style={{
                              backgroundColor: 'rgb(157, 211, 231)',
                              borderTop: '0.35mm solid rgb(98, 211, 241)',
                              borderLeft: '0.35mm solid rgb(98, 211, 241)',
                            }}
                          ></td>
                          <td
                            style={{
                              backgroundColor: 'rgb(157, 211, 231)',
                              borderTop: '0.35mm solid rgb(98, 211, 241)',
                              borderLeft: '0.35mm solid rgb(98, 211, 241)',
                            }}
                          ></td>
                          <td
                            style={{
                              backgroundColor: 'rgb(157, 211, 231)',
                              color: PDF_TEXT_PRIMARY,
                              padding: '2mm 2mm',
                              fontSize: '7pt',
                              fontWeight: 'bold',
                              borderTop: '0.35mm solid rgb(98, 211, 241)',
                              borderLeft: '0.35mm solid rgb(98, 211, 241)',
                            }}
                          >
                            {pdfFigure(
                              knownTotal(sectorRows.map(row => row.Total_Loss)),
                              formatCurrency
                            )}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  {/* Data source note */}
                  <p
                    style={{
                      marginTop: '3mm',
                      textAlign: 'center',
                      fontSize: '6.5pt',
                      fontStyle: 'italic',
                      color: PDF_TEXT_PRIMARY,
                    }}
                  >
                    {PDF_TEMPLATE_CONFIG.labels.dataSourceNote} {currencyStatement(displayCurrency)}
                    {sourceNote && <br />}
                    {sourceNote}
                  </p>

                  {isLastSectorPage && tableFooterBannerSrc && (
                    <img
                      src={tableFooterBannerSrc}
                      alt="About the project"
                      style={{
                        display: 'block',
                        width: `${getPdfContentWidthMm()}mm`,
                        height: `${(getPdfContentWidthMm() * 1153) / 2480}mm`,
                        objectFit: 'cover',
                        marginTop: '4mm',
                      }}
                    />
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {explanation && (
          <div
            className="relative bg-white"
            style={{
              width: `${PDF_TEMPLATE_CONFIG.page.widthMm}mm`,
              height: `${PDF_TEMPLATE_CONFIG.page.heightMm}mm`,
              fontFamily: 'Helvetica, Arial, sans-serif',
              pageBreakBefore: 'always',
              boxShadow: '0 18px 40px rgba(15, 23, 42, 0.18)',
              overflow: 'hidden',
              padding: `14mm ${PDF_TEMPLATE_CONFIG.page.horizontalMarginMm + 4}mm`,
              color: PDF_TEXT_PRIMARY,
              fontSize: '9.5pt',
              lineHeight: 1.4,
            }}
          >
            <h1
              style={{
                fontSize: '15pt',
                fontWeight: 'bold',
                color: PDF_TEXT_ACCENT,
                textAlign: 'center',
                margin: '0 0 5mm',
              }}
            >
              ABOUT THESE FIGURES
            </h1>

            <h2
              style={{
                fontSize: '11pt',
                fontWeight: 'bold',
                color: PDF_TEXT_ACCENT,
                margin: '0 0 2mm',
              }}
            >
              What the figures mean
            </h2>
            <dl style={{ margin: '0 0 4mm' }}>
              {explanation.definitions.map(item => (
                <div
                  key={item.label}
                  style={{ display: 'flex', gap: '3mm', marginBottom: '1.2mm' }}
                >
                  <dt style={{ fontWeight: 'bold', flex: '0 0 52mm' }}>{item.label}</dt>
                  <dd style={{ margin: 0 }}>{item.meaning}</dd>
                </div>
              ))}
            </dl>

            {explanation.interpretation.length > 0 && (
              <>
                <h2
                  style={{
                    fontSize: '11pt',
                    fontWeight: 'bold',
                    color: PDF_TEXT_ACCENT,
                    margin: '0 0 2mm',
                  }}
                >
                  What stands out
                </h2>
                <p style={{ margin: '0 0 4mm' }}>{explanation.interpretation.join(' ')}</p>
              </>
            )}

            <h2
              style={{
                fontSize: '11pt',
                fontWeight: 'bold',
                color: PDF_TEXT_ACCENT,
                margin: '0 0 2mm',
              }}
            >
              Reading the map (Fig. 1)
            </h2>
            <ul style={{ margin: '0 0 4mm', paddingLeft: '5mm', listStyle: 'disc' }}>
              {explanation.mapKey.map(line => (
                <li key={line} style={{ marginBottom: '1mm' }}>
                  {line}
                </li>
              ))}
            </ul>

            <div
              style={{
                border: '0.35mm solid rgb(98, 211, 241)',
                backgroundColor: 'rgb(241, 248, 252)',
                padding: '4mm 5mm',
              }}
            >
              <h2
                style={{
                  fontSize: '11pt',
                  fontWeight: 'bold',
                  color: PDF_TEXT_ACCENT,
                  margin: '0 0 2mm',
                }}
              >
                Method and limitations
              </h2>
              <table style={{ borderCollapse: 'collapse', margin: '0 0 3mm', fontSize: '9pt' }}>
                <tbody>
                  {explanation.methodRows.map(row => (
                    <tr key={row.label}>
                      <td
                        style={{
                          fontWeight: 'bold',
                          padding: '0.6mm 4mm 0.6mm 0',
                          verticalAlign: 'top',
                        }}
                      >
                        {row.label}
                      </td>
                      <td style={{ padding: '0.6mm 0' }}>{row.value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ul style={{ margin: 0, paddingLeft: '5mm', listStyle: 'disc', fontSize: '9pt' }}>
                {explanation.limitations.map(line => (
                  <li key={line} style={{ marginBottom: '0.8mm' }}>
                    {line}
                  </li>
                ))}
              </ul>
            </div>

            <p style={{ marginTop: '4mm', fontSize: '8pt', fontStyle: 'italic' }}>
              {explanation.about}
            </p>
          </div>
        )}

        {explanation?.guide && (
          <div
            className="relative bg-white"
            data-testid="pdf-reading-guide"
            style={{
              width: `${PDF_TEMPLATE_CONFIG.page.widthMm}mm`,
              height: `${PDF_TEMPLATE_CONFIG.page.heightMm}mm`,
              fontFamily: 'Helvetica, Arial, sans-serif',
              pageBreakBefore: 'always',
              boxShadow: '0 18px 40px rgba(15, 23, 42, 0.18)',
              overflow: 'hidden',
              padding: `14mm ${PDF_TEMPLATE_CONFIG.page.horizontalMarginMm + 4}mm`,
              color: PDF_TEXT_PRIMARY,
              fontSize: '9.5pt',
              lineHeight: 1.4,
            }}
          >
            <h1
              style={{
                fontSize: '15pt',
                fontWeight: 'bold',
                color: PDF_TEXT_ACCENT,
                textAlign: 'center',
                margin: '0 0 5mm',
              }}
            >
              READING THIS REPORT
            </h1>
            <GuideSections guide={explanation.guide} accent={PDF_TEXT_ACCENT} />
          </div>
        )}
      </div>
    );
  }
);

PDFTemplate.displayName = 'PDFTemplate';

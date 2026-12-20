import {
  CheckCircle2,
  Download,
  FileCheck2,
  Layers,
  RotateCcw,
  Scan,
  Shield,
  Sliders,
  UserCheck,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useState } from 'react';

interface ParticipantClinicalDossierProps {
  isOpen: boolean;
  onClose: () => void;
  participantId?: string;
}

export function ParticipantClinicalDossier({
  isOpen,
  onClose,
  participantId = 'PT-8942-ONC',
}: ParticipantClinicalDossierProps) {
  const [selectedOrgan, setSelectedOrgan] = useState<'lungs' | 'heart' | 'liver' | 'brain'>('lungs');
  const [sliceIndex, setSliceIndex] = useState<number>(36);
  const [contrastLevel, setContrastLevel] = useState<number>(65);
  const [zoomLevel, setZoomLevel] = useState<number>(100);
  const [activeTab, setActiveTab] = useState<'scan' | 'labs' | 'recist'>('scan');
  const [isCrosshairOn, setIsCrosshairOn] = useState<boolean>(true);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 bg-[#1a3429]/65 backdrop-blur-md animate-fade-in overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dossier-title"
    >
      <div className="relative w-full max-w-6xl rounded-2xl bg-[#F7F5EF] border border-[#E6E5DE] shadow-2xl overflow-hidden flex flex-col my-auto max-h-[94vh]">
        {/* Top Header / Status bar */}
        <div className="flex items-center justify-between px-6 py-4 bg-white border-b border-[#E6E5DE] sticky top-0 z-20">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#244638] text-[#D6C4A5] shadow-sm">
              <Scan size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 id="dossier-title" className="text-[17px] font-bold text-[#26332C]">
                  Participant Clinical Record & Simulated Imaging Dossier
                </h3>
                <span className="rounded-full bg-[#E6ECE5] px-2.5 py-0.5 text-[11px] font-semibold text-[#244638] border border-[#244638]/20">
                  Synthetic Demonstration Record
                </span>
              </div>
              <p className="text-[12px] text-[#78847C]">
                Trial Reference: <strong className="text-[#26332C]">CLN-001 (Demonstration Protocol)</strong> · Subject: <span className="font-mono font-semibold text-[#244638]">{participantId}</span> · Synthetic demonstration data — not real patient information or validated clinical results.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                alert('Exporting simulated clinical dossier summary for ' + participantId);
              }}
              className="hidden sm:flex items-center gap-1.5 rounded-xl border border-[#E6E5DE] bg-white px-3 py-1.5 text-[12px] font-medium text-[#244638] hover:bg-[#E6ECE5] transition-colors"
            >
              <Download size={14} />
              Export Demo Summary
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-[#78847C] hover:bg-[#E6ECE5] hover:text-[#26332C] transition-colors"
              aria-label="Close modal"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Participant Demographics Strip (Clearly Identified as Demonstration Data) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 px-6 py-3 bg-[#E6ECE5]/45 border-b border-[#E6E5DE] text-[12px]">
          <div>
            <span className="text-[#78847C] block text-[11px]">Demonstration Cohort</span>
            <span className="font-semibold text-[#26332C]">54 Y · Female (Synthetic)</span>
          </div>
          <div>
            <span className="text-[#78847C] block text-[11px]">Protocol Reference</span>
            <span className="font-semibold text-[#244638]">CLN-O-Dose Level 3 (Demo)</span>
          </div>
          <div>
            <span className="text-[#78847C] block text-[11px]">Trial Timeline</span>
            <span className="font-semibold text-[#26332C]">Cycle 4 · Day 14 (Illustrative)</span>
          </div>
          <div>
            <span className="text-[#78847C] block text-[11px]">Biomarker Reference</span>
            <span className="font-semibold text-[#26332C]">KRAS G12C+ (Synthetic Profile)</span>
          </div>
          <div>
            <span className="text-[#78847C] block text-[11px]">Demonstration Response</span>
            <span className="inline-flex items-center gap-1 font-semibold text-[#3A7D44]">
              <CheckCircle2 size={13} /> -32.4% Example Response
            </span>
          </div>
          <div>
            <span className="text-[#78847C] block text-[11px]">Review Workflow</span>
            <span className="inline-flex items-center gap-1 font-medium text-[#244638]">
              <UserCheck size={13} className="text-[#D6C4A5]" /> Illustrative Sign-Off
            </span>
          </div>
        </div>

        {/* Main Content Area */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            
            {/* Left Column: Anatomical Visualization (4 cols) */}
            <div className="lg:col-span-4 flex flex-col rounded-2xl bg-white border border-[#E6E5DE] p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h4 className="text-[14px] font-bold text-[#26332C] flex items-center gap-2">
                    <Layers size={16} className="text-[#244638]" />
                    Anatomical Target Map
                  </h4>
                  <p className="text-[11px] text-[#78847C]">Select an anatomical region to preview simulated planes</p>
                </div>
                <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-[#D6C4A5]/30 text-[#244638]">
                  Demonstration 3D
                </span>
              </div>

              {/* Anatomical SVG Silhouette with refined proportions & clear visual feedback */}
              <div className="relative flex-1 min-h-[320px] flex items-center justify-center bg-[#F7F5EF] rounded-xl border border-[#E6E5DE]/80 p-4 overflow-hidden">
                <svg
                  viewBox="0 0 200 380"
                  className="w-48 h-80 drop-shadow-sm select-none transition-transform duration-300"
                >
                  <defs>
                    <linearGradient id="bodyGradRefined" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#E6ECE5" />
                      <stop offset="50%" stopColor="#dce4dc" />
                      <stop offset="100%" stopColor="#ccd8cc" />
                    </linearGradient>
                    <filter id="glowEffect" x="-20%" y="-20%" width="140%" height="140%">
                      <feGaussianBlur stdDeviation="3" result="blur" />
                      <feComposite in="SourceGraphic" in2="blur" operator="over" />
                    </filter>
                  </defs>

                  {/* Refined Proportions Head */}
                  <ellipse cx="100" cy="40" rx="22" ry="26" fill="url(#bodyGradRefined)" stroke="#b8c6b8" strokeWidth="1.5" />
                  
                  {/* Neck */}
                  <path d="M 92 64 L 92 76 Q 100 78 108 76 L 108 64 Z" fill="url(#bodyGradRefined)" stroke="#b8c6b8" strokeWidth="1" />
                  
                  {/* Clavicle / Shoulders & Torso */}
                  <path
                    d="M 64 80 C 76 74, 124 74, 136 80 C 144 86, 142 120, 138 165 C 130 178, 125 180, 100 180 C 75 180, 70 178, 62 165 C 58 120, 56 86, 64 80 Z"
                    fill="url(#bodyGradRefined)"
                    stroke="#b8c6b8"
                    strokeWidth="1.5"
                  />
                  
                  {/* Pelvis & Hips */}
                  <path
                    d="M 62 165 C 70 178, 130 178, 138 165 C 142 185, 136 215, 128 220 C 100 226, 72 220, 62 220 C 58 215, 58 185, 62 165 Z"
                    fill="url(#bodyGradRefined)"
                    stroke="#b8c6b8"
                    strokeWidth="1.5"
                  />
                  
                  {/* Arms with natural slope */}
                  <path d="M 62 82 Q 44 130 38 185 Q 35 210 34 230" stroke="#b8c6b8" strokeWidth="12" strokeLinecap="round" fill="none" />
                  <path d="M 138 82 Q 156 130 162 185 Q 165 210 166 230" stroke="#b8c6b8" strokeWidth="12" strokeLinecap="round" fill="none" />
                  
                  {/* Legs with anatomical alignment */}
                  <path d="M 78 220 L 74 350" stroke="#b8c6b8" strokeWidth="16" strokeLinecap="round" fill="none" />
                  <path d="M 122 220 L 126 350" stroke="#b8c6b8" strokeWidth="16" strokeLinecap="round" fill="none" />

                  {/* Hotspot 1: Cerebral / CNS Region */}
                  <g
                    className="cursor-pointer group"
                    onClick={() => setSelectedOrgan('brain')}
                  >
                    <circle
                      cx="100"
                      cy="40"
                      r={selectedOrgan === 'brain' ? "15" : "11"}
                      fill={selectedOrgan === 'brain' ? "#244638" : "#64816C"}
                      stroke="#FFFFFF"
                      strokeWidth="2"
                      opacity="0.95"
                    />
                    <text x="100" y="43" textAnchor="middle" fill="#FFFFFF" fontSize="7.5" fontWeight="bold">CNS</text>
                  </g>

                  {/* Hotspot 2: Thoracic / Pulmonary Cavity */}
                  <g
                    className="cursor-pointer group"
                    onClick={() => setSelectedOrgan('lungs')}
                  >
                    <ellipse
                      cx="84"
                      cy="116"
                      rx={selectedOrgan === 'lungs' ? "15" : "13"}
                      ry={selectedOrgan === 'lungs' ? "22" : "18"}
                      fill={selectedOrgan === 'lungs' ? "#244638" : "#D6C4A5"}
                      stroke="#FFFFFF"
                      strokeWidth="1.5"
                      opacity="0.9"
                    />
                    <ellipse
                      cx="116"
                      cy="116"
                      rx={selectedOrgan === 'lungs' ? "15" : "13"}
                      ry={selectedOrgan === 'lungs' ? "22" : "18"}
                      fill={selectedOrgan === 'lungs' ? "#244638" : "#D6C4A5"}
                      stroke="#FFFFFF"
                      strokeWidth="1.5"
                      opacity="0.9"
                    />
                    {/* Neutral demonstration target indicator */}
                    <circle cx="100" cy="116" r="7" fill="#64816C" stroke="#FFFFFF" strokeWidth="1.5" />
                    <text x="100" y="119" textAnchor="middle" fill="#FFFFFF" fontSize="7" fontWeight="bold">THX</text>
                  </g>

                  {/* Hotspot 3: Cardiac Region */}
                  <g
                    className="cursor-pointer group"
                    onClick={() => setSelectedOrgan('heart')}
                  >
                    <circle
                      cx="106"
                      cy="128"
                      r={selectedOrgan === 'heart' ? "12" : "9"}
                      fill={selectedOrgan === 'heart' ? "#244638" : "#64816C"}
                      stroke="#FFFFFF"
                      strokeWidth="1.5"
                      opacity="0.95"
                    />
                    <text x="106" y="131" textAnchor="middle" fill="#FFFFFF" fontSize="6.5" fontWeight="bold">HRT</text>
                  </g>

                  {/* Hotspot 4: Hepatic Region */}
                  <g
                    className="cursor-pointer group"
                    onClick={() => setSelectedOrgan('liver')}
                  >
                    <ellipse
                      cx="115"
                      cy="154"
                      rx={selectedOrgan === 'liver' ? "14" : "11"}
                      ry={selectedOrgan === 'liver' ? "9" : "7"}
                      fill={selectedOrgan === 'liver' ? "#244638" : "#64816C"}
                      stroke="#FFFFFF"
                      strokeWidth="1.5"
                      opacity="0.95"
                    />
                    <text x="115" y="156.5" textAnchor="middle" fill="#FFFFFF" fontSize="6.5" fontWeight="bold">HEP</text>
                  </g>
                </svg>

                {/* Region Feedback Badge */}
                <div className="absolute bottom-3 left-3 right-3 rounded-lg bg-white/95 backdrop-blur-sm p-2.5 border border-[#E6E5DE] shadow-xs text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#26332C] flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-[#244638]" />
                      Selected: {
                        selectedOrgan === 'lungs'
                          ? 'Thoracic Region (Demonstration Area)'
                          : selectedOrgan === 'heart'
                            ? 'Cardiac Region (Demonstration Area)'
                            : selectedOrgan === 'liver'
                              ? 'Hepatic Region (Demonstration Area)'
                              : 'CNS / Cerebral Region (Demonstration Area)'
                      }
                    </span>
                    <span className="text-[#244638] font-bold text-[10px]">Slice #{sliceIndex}/72</span>
                  </div>
                  <p className="text-[10px] text-[#78847C] mt-0.5 leading-tight">
                    Demonstration anatomical reference — illustrative visual model only.
                  </p>
                </div>
              </div>

              {/* Organ selection buttons */}
              <div className="grid grid-cols-4 gap-1 mt-3">
                {[
                  { id: 'lungs', label: 'Thoracic' },
                  { id: 'heart', label: 'Cardiac' },
                  { id: 'liver', label: 'Hepatic' },
                  { id: 'brain', label: 'Cerebral' },
                ].map((item) => (
                  <button
                    key={item.id}
                    onClick={() => setSelectedOrgan(item.id as any)}
                    className={`py-1.5 px-1 rounded-lg text-[11px] font-semibold text-center truncate transition-all ${
                      selectedOrgan === item.id
                        ? 'bg-[#244638] text-white shadow-xs'
                        : 'bg-[#E6ECE5]/60 text-[#26332C] hover:bg-[#E6ECE5]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Right Column: Dark Neutral Scan Viewport + Controls (8 cols) */}
            <div className="lg:col-span-8 flex flex-col rounded-2xl bg-white border border-[#E6E5DE] p-5 shadow-sm">
              {/* Tab Selector */}
              <div className="flex items-center justify-between border-b border-[#E6E5DE] pb-3 mb-4">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setActiveTab('scan')}
                    className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold transition-all ${
                      activeTab === 'scan'
                        ? 'bg-[#244638] text-white shadow-xs'
                        : 'text-[#78847C] hover:text-[#26332C] hover:bg-[#E6ECE5]'
                    }`}
                  >
                    Simulated Scan Viewport
                  </button>
                  <button
                    onClick={() => setActiveTab('recist')}
                    className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold transition-all ${
                      activeTab === 'recist'
                        ? 'bg-[#244638] text-white shadow-xs'
                        : 'text-[#78847C] hover:text-[#26332C] hover:bg-[#E6ECE5]'
                    }`}
                  >
                    Illustrative RECIST 1.1 Metrics
                  </button>
                  <button
                    onClick={() => setActiveTab('labs')}
                    className={`px-3 py-1.5 rounded-xl text-[12px] font-semibold transition-all ${
                      activeTab === 'labs'
                        ? 'bg-[#244638] text-white shadow-xs'
                        : 'text-[#78847C] hover:text-[#26332C] hover:bg-[#E6ECE5]'
                    }`}
                  >
                    Demonstration Lab Telemetry
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono text-[#78847C]">Simulated CT Ax 1.25mm</span>
                  <span className="h-2 w-2 rounded-full bg-[#3A7D44]" />
                </div>
              </div>

              {activeTab === 'scan' && (
                <div className="space-y-4">
                  {/* Medical Scan Viewport (Dark Neutral #14171a for Grayscale Image Fidelity) */}
                  <div className="relative h-[290px] w-full rounded-xl bg-[#14171a] border border-[#244638]/40 overflow-hidden flex items-center justify-center shadow-inner">
                    {/* Simulated Medical Grid overlay */}
                    <div
                      className="absolute inset-0 pointer-events-none opacity-20"
                      style={{
                        backgroundImage:
                          'linear-gradient(to right, #64816C 1px, transparent 1px), linear-gradient(to bottom, #64816C 1px, transparent 1px)',
                        backgroundSize: '24px 24px',
                      }}
                    />

                    {/* Grayscale CT Cross-Section Simulation */}
                    <div
                      className="relative flex items-center justify-center transition-all duration-200"
                      style={{
                        transform: `scale(${zoomLevel / 100})`,
                        filter: `contrast(${contrastLevel}%)`,
                      }}
                    >
                      <svg width="240" height="240" viewBox="0 0 200 200" className="select-none">
                        {/* Outer Body Contour (Thoracic Cross-section) */}
                        <path
                          d="M 30 100 Q 30 40 100 35 Q 170 40 170 100 Q 170 160 100 165 Q 30 160 30 100 Z"
                          fill="#22272c"
                          stroke="#48535e"
                          strokeWidth="2"
                        />
                        {/* Spine */}
                        <circle cx="100" cy="150" r="14" fill="#697684" stroke="#8997a5" strokeWidth="1.5" />
                        <circle cx="100" cy="150" r="6" fill="#1c2024" />

                        {/* Ribcage arcs */}
                        <path d="M 40 75 Q 35 100 45 130" stroke="#5a6674" strokeWidth="3" fill="none" />
                        <path d="M 160 75 Q 165 100 155 130" stroke="#5a6674" strokeWidth="3" fill="none" />

                        {/* Aeration chambers */}
                        <path
                          d="M 48 95 Q 50 60 85 65 Q 92 85 88 125 Q 60 135 48 95 Z"
                          fill="#15191d"
                          stroke="#38424d"
                          strokeWidth="1.5"
                        />
                        <path
                          d="M 152 95 Q 150 60 115 65 Q 108 85 112 125 Q 140 135 152 95 Z"
                          fill="#15191d"
                          stroke="#38424d"
                          strokeWidth="1.5"
                        />

                        {/* Illustrative Demonstration Area (Not a validated finding) */}
                        <g>
                          <ellipse cx="68" cy="85" rx="14" ry="11" fill="#7d8b99" stroke="#D6C4A5" strokeWidth="1.5" />
                          <circle cx="68" cy="85" r="4" fill="#a0b0c0" />
                          {/* Caliper overlay */}
                          {isCrosshairOn && (
                            <>
                              <line x1="50" y1="85" x2="86" y2="85" stroke="#D6C4A5" strokeWidth="1" strokeDasharray="2,2" />
                              <line x1="68" y1="70" x2="68" y2="100" stroke="#D6C4A5" strokeWidth="1" strokeDasharray="2,2" />
                              <text x="88" y="82" fill="#D6C4A5" fontSize="7" fontFamily="monospace">28.5 mm (Demo)</text>
                            </>
                          )}
                        </g>

                        {/* Mediastinal shadow */}
                        <ellipse cx="102" cy="105" rx="18" ry="24" fill="#303840" />
                      </svg>
                    </div>

                    {/* HUD Overlays (Clearly Labeled as Simulated Demonstration) */}
                    <div className="absolute top-2.5 left-3 text-[10px] font-mono text-white/70 space-y-0.5 pointer-events-none">
                      <div className="text-[#D6C4A5] font-semibold">SIMULATED SCAN VIEWER (DEMO)</div>
                      <div>SUBJECT: {participantId} (SYNTHETIC)</div>
                      <div>STUDY: CLN-001 (ILLUSTRATIVE)</div>
                      <div>PLANE: THORACIC CROSS-SECTION</div>
                    </div>

                    <div className="absolute top-2.5 right-3 text-[10px] font-mono text-white/70 text-right space-y-0.5 pointer-events-none">
                      <div className="text-[#D6C4A5]">DEMO CALIPER: 28.5 mm</div>
                      <div>SLICE: {sliceIndex}/72 (SIMULATED)</div>
                      <div>FOV: 350mm · ST: 1.25mm</div>
                      <div>WINDOW: LUNG (W1400/L-500)</div>
                    </div>

                    <div className="absolute bottom-2.5 left-3 text-[10px] font-mono text-white/60 pointer-events-none">
                      ZOOM: {zoomLevel}% · CONTRAST: {contrastLevel}%
                    </div>

                    <div className="absolute bottom-2.5 right-3 text-[10px] font-mono text-[#D6C4A5] bg-[#244638]/90 px-2 py-0.5 rounded border border-[#D6C4A5]/30">
                      SYNTHETIC DEMO IMAGE
                    </div>
                  </div>

                  {/* Demonstration Viewport Control Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-4 p-3 rounded-xl bg-[#F7F5EF] border border-[#E6E5DE] text-[12px]">
                    {/* Demonstration Slice Slider */}
                    <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                      <span className="text-[#78847C] font-semibold text-[11px] shrink-0">Demo Slice:</span>
                      <input
                        type="range"
                        min="1"
                        max="72"
                        value={sliceIndex}
                        onChange={(e) => setSliceIndex(Number(e.target.value))}
                        className="w-full accent-[#244638] cursor-pointer"
                        aria-label="Demonstration Slice Slider"
                      />
                      <span className="font-mono text-[#244638] font-bold text-[11px] w-8 text-right">
                        #{sliceIndex}
                      </span>
                    </div>

                    {/* Demonstration Contrast & Zoom Controls */}
                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-1.5">
                        <Sliders size={13} className="text-[#78847C]" />
                        <span className="text-[#78847C] text-[11px]">Contrast:</span>
                        <input
                          type="range"
                          min="30"
                          max="120"
                          value={contrastLevel}
                          onChange={(e) => setContrastLevel(Number(e.target.value))}
                          className="w-16 accent-[#64816C] cursor-pointer"
                          aria-label="Demonstration Contrast Slider"
                        />
                      </div>

                      <div className="flex items-center gap-1 bg-white border border-[#E6E5DE] rounded-lg p-0.5">
                        <button
                          onClick={() => setZoomLevel((z) => Math.max(z - 10, 70))}
                          className="p-1 text-[#78847C] hover:text-[#244638]"
                          title="Zoom Out"
                        >
                          <ZoomOut size={13} />
                        </button>
                        <span className="text-[10px] font-mono px-1 font-semibold text-[#26332C]">
                          {zoomLevel}%
                        </span>
                        <button
                          onClick={() => setZoomLevel((z) => Math.min(z + 10, 160))}
                          className="p-1 text-[#78847C] hover:text-[#244638]"
                          title="Zoom In"
                        >
                          <ZoomIn size={13} />
                        </button>
                      </div>

                      <button
                        onClick={() => setIsCrosshairOn(!isCrosshairOn)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                          isCrosshairOn
                            ? 'bg-[#244638] text-white border-[#244638]'
                            : 'bg-white text-[#78847C] border-[#E6E5DE]'
                        }`}
                      >
                        Calipers
                      </button>

                      <button
                        onClick={() => {
                          setZoomLevel(100);
                          setContrastLevel(65);
                          setSliceIndex(36);
                        }}
                        className="p-1.5 text-[#78847C] hover:text-[#244638] rounded-lg border border-[#E6E5DE] bg-white"
                        title="Reset Demo View"
                      >
                        <RotateCcw size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'recist' && (
                <div className="space-y-4 animate-fade-in text-[12px]">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-xl border border-[#E6E5DE] bg-[#F7F5EF] p-3.5">
                      <span className="text-[#78847C] text-[11px] block">Baseline Measurement (Day 0)</span>
                      <span className="text-[18px] font-bold text-[#26332C]">42.1 mm</span>
                      <span className="text-[10px] text-[#78847C] block mt-0.5">Illustrative Baseline Example</span>
                    </div>
                    <div className="rounded-xl border border-[#E6E5DE] bg-[#F7F5EF] p-3.5">
                      <span className="text-[#78847C] text-[11px] block">Subsequent Measurement (Cycle 4)</span>
                      <span className="text-[18px] font-bold text-[#244638]">28.5 mm</span>
                      <span className="text-[10px] text-[#3A7D44] font-medium block mt-0.5">Δ -13.6 mm (-32.4% Example)</span>
                    </div>
                    <div className="rounded-xl border border-[#3A7D44]/30 bg-green-50/60 p-3.5">
                      <span className="text-[#3A7D44] text-[11px] font-bold block">Demonstration Category</span>
                      <span className="text-[18px] font-bold text-[#3A7D44]">Partial Response (PR)</span>
                      <span className="text-[10px] text-[#3A7D44] block mt-0.5">Synthetic criteria example</span>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#E6E5DE] p-4 bg-white">
                    <h5 className="font-bold text-[#26332C] mb-2 flex items-center gap-1.5">
                      <FileCheck2 size={15} className="text-[#244638]" />
                      Illustrative Review Workflow Summary (Demonstration)
                    </h5>
                    <p className="text-[#78847C] text-[12px] leading-relaxed">
                      "Illustrative radiologist review commentary for prototype demonstration. In actual clinical research operations, imaging evaluations require certified central review workflows, validated independent assessments, and compliance with clinical study protocol criteria."
                    </p>
                    <div className="mt-3 pt-3 border-t border-[#E6E5DE] flex items-center justify-between text-[11px]">
                      <span className="text-[#26332C] font-semibold">Demonstration Reviewer Profile: Dr. Vikram Reddy (Illustrative)</span>
                      <span className="text-[#78847C]">Synthetic Timestamp: Demonstration Record</span>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'labs' && (
                <div className="space-y-3 animate-fade-in text-[12px]">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="rounded-xl border border-[#E6E5DE] p-3 bg-[#F7F5EF]">
                      <span className="text-[#78847C] text-[11px]">Hemoglobin (Demo)</span>
                      <div className="text-[16px] font-bold text-[#26332C]">13.2 g/dL</div>
                      <span className="text-[10px] text-[#3A7D44]">Synthetic reference range</span>
                    </div>
                    <div className="rounded-xl border border-[#E6E5DE] p-3 bg-[#F7F5EF]">
                      <span className="text-[#78847C] text-[11px]">Neutrophils (Demo)</span>
                      <div className="text-[16px] font-bold text-[#26332C]">2,850 /μL</div>
                      <span className="text-[10px] text-[#3A7D44]">Synthetic reference range</span>
                    </div>
                    <div className="rounded-xl border border-[#E6E5DE] p-3 bg-[#F7F5EF]">
                      <span className="text-[#78847C] text-[11px]">ALT / AST (Demo)</span>
                      <div className="text-[16px] font-bold text-[#26332C]">24 / 28 U/L</div>
                      <span className="text-[10px] text-[#3A7D44]">Synthetic reference range</span>
                    </div>
                    <div className="rounded-xl border border-[#E6E5DE] p-3 bg-[#F7F5EF]">
                      <span className="text-[#78847C] text-[11px]">ECG QTcF (Demo)</span>
                      <div className="text-[16px] font-bold text-[#26332C]">412 ms</div>
                      <span className="text-[10px] text-[#3A7D44]">Synthetic reference range</span>
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#E6E5DE] p-3.5 bg-white">
                    <span className="text-[12px] font-bold text-[#26332C] block mb-2">Laboratory Protocol Review Interface</span>
                    <p className="text-[11px] text-[#78847C] leading-relaxed">
                      Synthetic demonstration laboratory metrics. In an operational clinical trial, all laboratory findings and treatment continuation decisions must be verified through accredited laboratory interfaces and evaluated by authorized medical investigators.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer / Neutral Regulatory Notice */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-6 py-3.5 bg-white border-t border-[#E6E5DE] text-[11px] text-[#78847C]">
          <div className="flex items-center gap-2">
            <Shield size={14} className="text-[#244638]" />
            <span>Synthetic demonstration data — not real patient information or validated clinical results.</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl border border-[#E6E5DE] bg-white text-[#26332C] font-semibold hover:bg-[#E6ECE5] transition-colors"
            >
              Close Dossier
            </button>
            <button
              onClick={() => {
                alert('Simulated demonstration review recorded for ' + participantId);
                onClose();
              }}
              className="px-4 py-1.5 rounded-xl bg-[#244638] text-white font-semibold hover:bg-[#2d5645] transition-colors shadow-xs"
            >
              Simulate Sign-Off (Demo)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

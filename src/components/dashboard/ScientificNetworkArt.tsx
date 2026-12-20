export function ScientificNetworkArt() {
  return (
    <svg
      className="scientific-network-art"
      viewBox="0 0 1680 960"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id="signal-aurora">
          <stop stopColor="#48B99C" stopOpacity=".42" />
          <stop offset=".62" stopColor="#16876E" stopOpacity=".12" />
          <stop offset="1" stopColor="#16876E" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="signal-champagne" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#F0D89A" stopOpacity="0" />
          <stop offset=".44" stopColor="#E6C77E" stopOpacity=".66" />
          <stop offset="1" stopColor="#83D6C2" stopOpacity=".16" />
        </linearGradient>
        <linearGradient id="signal-teal" x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="#42BDA2" stopOpacity="0" />
          <stop offset=".52" stopColor="#78D9C2" stopOpacity=".62" />
          <stop offset="1" stopColor="#E5C67F" stopOpacity=".12" />
        </linearGradient>
        <filter id="signal-soft-glow" x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
      </defs>

      <g className="signal-field">
        <ellipse cx="168" cy="485" rx="370" ry="400" fill="url(#signal-aurora)" opacity=".58" />
        <ellipse cx="1510" cy="452" rx="390" ry="430" fill="url(#signal-aurora)" opacity=".52" />
        <ellipse cx="825" cy="497" rx="380" ry="330" fill="url(#signal-aurora)" opacity=".13" />

        <g className="signal-orbits" strokeWidth="1.35">
          <ellipse className="signal-orbit signal-orbit-left" cx="188" cy="480" rx="156" ry="333" transform="rotate(18 188 480)" stroke="url(#signal-champagne)" strokeOpacity=".36" />
          <ellipse className="signal-orbit signal-orbit-left signal-orbit-reverse" cx="188" cy="480" rx="235" ry="286" transform="rotate(-31 188 480)" stroke="url(#signal-teal)" strokeOpacity=".28" />
          <ellipse className="signal-orbit signal-orbit-right" cx="1500" cy="469" rx="165" ry="347" transform="rotate(-16 1500 469)" stroke="url(#signal-teal)" strokeOpacity=".34" />
          <ellipse className="signal-orbit signal-orbit-right signal-orbit-reverse" cx="1500" cy="469" rx="245" ry="285" transform="rotate(29 1500 469)" stroke="url(#signal-champagne)" strokeOpacity=".24" />
        </g>

        <g className="signal-ribbons" fill="none" strokeLinecap="round">
          <path className="signal-ribbon signal-ribbon-gold" d="M-60 736C58 648 105 499 205 445s183-14 215 70-18 161-108 223S144 856 58 938" stroke="url(#signal-champagne)" strokeWidth="2.2" />
          <path className="signal-ribbon signal-ribbon-teal" d="M-30 282c130 114 178 256 293 282 104 24 169-63 126-148-39-77-130-104-201-157S95 133 168 26" stroke="url(#signal-teal)" strokeWidth="1.8" />
          <path className="signal-ribbon signal-ribbon-gold" d="M1690 187c-116 95-164 227-270 252-103 25-170-48-137-131 30-76 116-108 187-158s96-120 71-194" stroke="url(#signal-champagne)" strokeWidth="2" />
          <path className="signal-ribbon signal-ribbon-teal" d="M1712 784c-126-92-173-233-285-264-101-28-174 51-135 134 35 75 128 108 204 157s97 116 74 180" stroke="url(#signal-teal)" strokeWidth="1.9" />
          <path className="signal-ribbon signal-ribbon-faint" d="M-30 520c146-54 251-101 367-99m1002 25c125-10 224 40 386 95" stroke="#C6D6C9" strokeOpacity=".2" strokeWidth="1" />
        </g>

        <g className="signal-links" stroke="#8FC8B3" strokeOpacity=".24" strokeWidth="1">
          <path d="m54 321 81-62 97 38 57 92-85 63-100-32-50-99Zm81-62 19 161m78-123-178 91m128 2 100-31" />
          <path d="m95 652 89-54 103 32 54 92-84 70-104-35-58-105Zm89-54 11 159m92-127-161 105m103 3 112-16" />
          <path d="m1436 277 93-60 95 39 60 94-85 64-102-34-61-103Zm93-60 16 163m95-124-180 95m119 4 105-35" />
          <path d="m1385 631 88-60 102 31 59 96-87 67-103-34-59-100Zm88-60 14 161m102-130-175 97m116 3 104-34" />
        </g>

        <g className="signal-particles" fill="#E4C982">
          <circle cx="54" cy="321" r="2.6" /><circle cx="135" cy="259" r="3.2" /><circle cx="232" cy="297" r="2.3" />
          <circle cx="204" cy="452" r="2.8" /><circle cx="95" cy="652" r="2.5" /><circle cx="184" cy="598" r="3.1" />
          <circle cx="1436" cy="277" r="2.4" /><circle cx="1529" cy="217" r="3.1" /><circle cx="1624" cy="256" r="2.4" />
          <circle cx="1584" cy="413" r="2.8" /><circle cx="1385" cy="631" r="2.5" /><circle cx="1473" cy="571" r="3.2" />
        </g>
        <g className="signal-particles signal-particles-teal" fill="#82DCC6">
          <circle cx="342" cy="184" r="1.8" /><circle cx="394" cy="683" r="1.7" /><circle cx="1290" cy="169" r="1.9" />
          <circle cx="1311" cy="749" r="1.8" /><circle cx="78" cy="476" r="1.6" /><circle cx="1607" cy="506" r="1.7" />
        </g>
        <g className="signal-beacons" filter="url(#signal-soft-glow)" fill="#E9CB86">
          <circle cx="205" cy="445" r="8" /><circle cx="1310" cy="439" r="7" />
        </g>
      </g>
    </svg>
  );
}

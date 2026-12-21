import React from "react";

/**
 * Hidden global SVG optical lens filter for Apple Liquid Glass hero chrome.
 * Applied strictly to floating chrome refraction pseudo-layers (sidebar, top header capsule,
 * active pill, modals) — NEVER on text content or large scrolling lists.
 */
export const LiquidGlassFilters: React.FC = () => {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none fixed h-0 w-0 opacity-0"
      width="0"
      height="0"
    >
      <defs>
        <filter
          id="liquid-glass-refract"
          x="-8%"
          y="-8%"
          width="116%"
          height="116%"
          colorInterpolationFilters="sRGB"
        >
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.012 0.018"
            numOctaves="2"
            seed="7"
            result="lensNoise"
          />
          <feGaussianBlur in="lensNoise" stdDeviation="3.2" result="softLens" />
          <feDisplacementMap
            in="SourceGraphic"
            in2="softLens"
            scale="10"
            xChannelSelector="R"
            yChannelSelector="G"
            result="refracted"
          />
          <feSpecularLighting
            in="softLens"
            surfaceScale="2.2"
            specularConstant="0.55"
            specularExponent="28"
            lightingColor="#ffffff"
            result="specularRim"
          >
            <fePointLight x="-80" y="-120" z="180" />
          </feSpecularLighting>
          <feComposite
            in="specularRim"
            in2="SourceAlpha"
            operator="in"
            result="clippedSpec"
          />
          <feBlend
            in="refracted"
            in2="clippedSpec"
            mode="screen"
          />
        </filter>
      </defs>
    </svg>
  );
};

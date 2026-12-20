import { ScientificNetworkArt } from '../dashboard/ScientificNetworkArt';

export function ScientificResearchScene() {
  return (
    <div
      data-scene-loaded="true"
      className="research-scene research-scene-ready"
      aria-hidden="true"
    >
      <div className="research-scene-fallback">
        <ScientificNetworkArt />
      </div>
      <div className="research-scene-glow research-scene-glow-left" />
      <div className="research-scene-glow research-scene-glow-right" />
      <div className="research-scene-aura research-scene-aura-left" />
      <div className="research-scene-aura research-scene-aura-right" />
    </div>
  );
}

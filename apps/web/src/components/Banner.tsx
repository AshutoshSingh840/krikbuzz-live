import type { Banner as BannerState } from '../hooks/useMatchCentre';

export function Banner({ banner }: { banner: BannerState | null }) {
  return (
    <div id="banner" className="banner wrap" role="alert" hidden={!banner} data-tone={banner?.tone}>
      {banner && <span>{banner.text}</span>}
      {banner?.action && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={banner.action.run}>{banner.action.label}</button>
      )}
    </div>
  );
}

/** 見せ消し用アニメーション時間。各要素の.is-visible用CSSトランジション（例:
 *  .fade-visible, .icon-popover）と長さを揃えてある。 */
const FADE_TRANSITION_MS = 180;

/**
 * 「出たり消えたりする要素」の表示・非表示をアニメーションさせる関数を作る。
 * 表示するときはhidden属性を外してから1フレーム分ブラウザに確定させ、
 * .is-visibleクラスを足してフェードイン。隠すときは.is-visibleを外して
 * フェードアウトさせてから、トランジションが終わるのを待ってhidden属性を
 * 戻す（アンマウント）。マウント/アンマウントをアニメーションさせるための定番の
 * 手順で、要素ごとに専用のタイマーをクロージャで持つため、複数の要素に使っても
 * 互いに干渉しない。
 *
 * テンプレートのポップアップメニュー（toolbar.ts）や、下部バーの中身の
 * クロスフェード（main.ts）など、複数箇所で同じ仕組みが必要になったため
 * 共通化した。
 */
export function createFadeVisibility(el: HTMLElement): (show: boolean) => void {
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let showRaf1: number | undefined;
  let showRaf2: number | undefined;
  return (show: boolean) => {
    clearTimeout(hideTimer);
    if (showRaf1 !== undefined) {
      cancelAnimationFrame(showRaf1);
      showRaf1 = undefined;
    }
    if (showRaf2 !== undefined) {
      cancelAnimationFrame(showRaf2);
      showRaf2 = undefined;
    }
    if (show) {
      el.hidden = false;
      showRaf1 = requestAnimationFrame(() => {
        showRaf1 = undefined;
        showRaf2 = requestAnimationFrame(() => {
          showRaf2 = undefined;
          el.classList.add("is-visible");
        });
      });
    } else {
      el.classList.remove("is-visible");
      hideTimer = setTimeout(() => {
        el.hidden = true;
      }, FADE_TRANSITION_MS);
    }
  };
}

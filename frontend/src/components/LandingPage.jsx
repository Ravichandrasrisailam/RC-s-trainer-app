import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { LANDING_SLIDES, clampSlide, nextSlide, previousSlide } from "../lib/frontDoor";
import { LANDING_IMAGES } from "../lib/landingImages";

// Signed-out front door, matching the original flow: image + context slides
// first, and the LAST slide is the sign-in page itself (create account /
// sign in form over the final slide image). Skip jumps straight to it.
export default function LandingPage({ renderAuth, initialSlide = 0, initialAuthMode = "register" }) {
  const [index, setIndex] = useState(() => clampSlide(initialSlide));
  const [authMode, setAuthMode] = useState(initialAuthMode);
  const touchStartX = useRef(null);
  const slide = LANDING_SLIDES[index];
  const isLast = index === LANDING_SLIDES.length - 1;

  // Preload the remaining slide images so swiping never waits on the network.
  useEffect(() => {
    for (const item of LANDING_SLIDES) {
      const img = new Image();
      img.src = LANDING_IMAGES[item.id];
    }
  }, []);

  function goTo(next) {
    setIndex(clampSlide(next));
  }

  function skipToSignIn() {
    setAuthMode("login");
    goTo(LANDING_SLIDES.length - 1);
  }

  function onTouchStart(event) {
    touchStartX.current = event.touches[0]?.clientX ?? null;
  }

  function onTouchEnd(event) {
    if (touchStartX.current === null || isLast) return;
    const endX = event.changedTouches[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) < 48) return;
    goTo(delta < 0 ? nextSlide(index) : previousSlide(index));
  }

  function onKeyDown(event) {
    if (isLast) return;
    if (event.key === "ArrowRight") goTo(nextSlide(index));
    if (event.key === "ArrowLeft") goTo(previousSlide(index));
  }

  return (
    <main className="landing-shell">
      <img
        key={slide.id}
        className="landing-bg"
        src={LANDING_IMAGES[slide.id]}
        alt={slide.imageAlt}
        fetchPriority={index === 0 ? "high" : "auto"}
      />
      <div className="landing-scrim" aria-hidden="true" />
      <header className="landing-topbar">
        <div className="auth-brand landing-brand">
          <span className="brand-mark">RC</span>
          <span>RC TRAINER</span>
        </div>
        {!isLast && (
          <nav className="landing-actions" aria-label="Account">
            <button type="button" className="landing-skip" onClick={skipToSignIn}>Skip</button>
          </nav>
        )}
      </header>

      {isLast ? (
        <section className="landing-slide landing-auth" aria-label="Sign in or create account">
          {renderAuth(authMode)}
          <p className="landing-count" aria-live="polite">
            Slide {index + 1} of {LANDING_SLIDES.length}: Sign in
          </p>
        </section>
      ) : (
        <section
          className="landing-slide"
          aria-roledescription="carousel"
          aria-label="Why RC Trainer"
          tabIndex={0}
          onKeyDown={onKeyDown}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <div className="eyebrow">{slide.eyebrow}</div>
          <h1>{slide.title}</h1>
          <p className="landing-body">{slide.body}</p>
          <ul className="landing-points">
            {slide.points.map(point => (
              <li key={point}><Check size={15} aria-hidden="true" />{point}</li>
            ))}
          </ul>
          <p className="landing-count" aria-live="polite">
            Slide {index + 1} of {LANDING_SLIDES.length}: {slide.title}
          </p>
        </section>
      )}

      <footer className="landing-footer">
        <div className="landing-dots" role="tablist" aria-label="Landing slides">
          {LANDING_SLIDES.map((item, dotIndex) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={dotIndex === index}
              aria-label={dotIndex === LANDING_SLIDES.length - 1
                ? `Go to slide ${dotIndex + 1}: Sign in`
                : `Go to slide ${dotIndex + 1}: ${item.title}`}
              className={dotIndex === index ? "landing-dot active" : "landing-dot"}
              onClick={() => goTo(dotIndex)}
            />
          ))}
        </div>
        <div className="landing-nav">
          {index > 0 && (
            <button type="button" className="secondary" onClick={() => goTo(previousSlide(index))}>
              <ArrowLeft size={15} aria-hidden="true" /> Back
            </button>
          )}
          {!isLast && (
            <button type="button" className="primary" onClick={() => goTo(nextSlide(index))}>
              Next <ArrowRight size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </footer>
    </main>
  );
}

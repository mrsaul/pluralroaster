import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { SwipeableOrderCard, cardTapAction } from "@/components/orders/SwipeableOrderCard";

function setup(open = false, child: React.ReactNode = <p>Café X</p>) {
  const props = {
    open,
    onOpenChange: vi.fn(),
    onOpenOrder: vi.fn(),
    onDelete: vi.fn(),
  };
  render(<SwipeableOrderCard {...props}>{child}</SwipeableOrderCard>);
  const card = screen.getByTestId("swipeable-order-card");
  return { props, card };
}

function swipe(el: HTMLElement, from: [number, number], to: [number, number]) {
  fireEvent.touchStart(el, { touches: [{ clientX: from[0], clientY: from[1] }] });
  fireEvent.touchMove(el, { touches: [{ clientX: to[0], clientY: to[1] }] });
  fireEvent.touchEnd(el, { changedTouches: [{ clientX: to[0], clientY: to[1] }] });
}

describe("SwipeableOrderCard", () => {
  it("swipe left past 60px asks to open", () => {
    const { props, card } = setup();
    swipe(card, [300, 100], [220, 100]);
    expect(props.onOpenChange).toHaveBeenCalledWith(true);
  });

  it("short swipe springs back", () => {
    const { props, card } = setup();
    swipe(card, [300, 100], [260, 100]);
    expect(props.onOpenChange).not.toHaveBeenCalledWith(true);
  });

  it("vertical move does not open", () => {
    const { props, card } = setup();
    swipe(card, [300, 100], [290, 200]);
    expect(props.onOpenChange).not.toHaveBeenCalledWith(true);
  });

  it("a fast flick whose last move and lift arrive before a re-render still opens", () => {
    const { props, card } = setup();
    fireEvent.touchStart(card, { touches: [{ clientX: 300, clientY: 100 }] });
    act(() => {
      fireEvent.touchMove(card, { touches: [{ clientX: 220, clientY: 100 }] });
      fireEvent.touchEnd(card, { changedTouches: [{ clientX: 220, clientY: 100 }] });
    });
    expect(props.onOpenChange).toHaveBeenCalledWith(true);
  });

  it("a cancelled touch springs back without opening", () => {
    const { props, card } = setup();
    fireEvent.touchStart(card, { touches: [{ clientX: 300, clientY: 100 }] });
    fireEvent.touchMove(card, { touches: [{ clientX: 200, clientY: 100 }] });
    fireEvent.touchCancel(card, { changedTouches: [{ clientX: 200, clientY: 100 }] });
    expect(props.onOpenChange).not.toHaveBeenCalledWith(true);
    expect(card.style.transform).toBe("translateX(0px)");
  });

  it("swipe right does not open", () => {
    const { props, card } = setup();
    swipe(card, [100, 100], [200, 100]);
    expect(props.onOpenChange).not.toHaveBeenCalledWith(true);
  });

  it("tap opens the order", () => {
    const { props, card } = setup();
    fireEvent.click(card);
    expect(props.onOpenOrder).toHaveBeenCalledTimes(1);
  });

  it("click after a swipe does not open the order", () => {
    const { props, card } = setup();
    swipe(card, [300, 100], [220, 100]);
    fireEvent.click(card);
    expect(props.onOpenOrder).not.toHaveBeenCalled();
  });

  it("a click long after a swipe opens the order", () => {
    vi.useFakeTimers();
    try {
      const { props, card } = setup();
      swipe(card, [300, 100], [220, 100]);
      vi.advanceTimersByTime(1000);
      fireEvent.click(card);
      expect(props.onOpenOrder).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tap on an open card closes it without opening the order", () => {
    const { props, card } = setup(true);
    fireEvent.click(card);
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
    expect(props.onOpenOrder).not.toHaveBeenCalled();
  });

  it("Supprimer button deletes and closes", () => {
    const { props } = setup(true);
    fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    expect(props.onDelete).toHaveBeenCalledTimes(1);
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
    expect(props.onOpenOrder).not.toHaveBeenCalled();
  });

  it("closed card hides the action from assistive tech", () => {
    setup(false);
    expect(screen.queryByRole("button", { name: "Supprimer" })).toBeNull();
  });

  it("children's own buttons still work", () => {
    const valider = vi.fn();
    const { props } = setup(
      false,
      <button type="button" onClick={(e) => { e.stopPropagation(); valider(); }}>Valider</button>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Valider" }));
    expect(valider).toHaveBeenCalledTimes(1);
    expect(props.onOpenOrder).not.toHaveBeenCalled();
  });

  it("lets the page scroll vertically", () => {
    const { card } = setup();
    expect(card.style.touchAction).toBe("pan-y pinch-zoom");
  });
});

describe("cardTapAction", () => {
  it("opens the tapped order when no card is open", () => {
    expect(cardTapAction(null, "b")).toBe("open-order");
  });
  it("only closes the open card when another card is tapped", () => {
    expect(cardTapAction("a", "b")).toBe("close-open-card");
  });
});

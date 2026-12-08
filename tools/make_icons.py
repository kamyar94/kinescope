"""Draws the app's PNG icons from the same design as the SVG icon"""

import os

import cv2
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "icons")
BG, RING, LINE = (28, 20, 15), (70, 53, 42), (242, 235, 230)               # BGR
DOTS = [((32, 13), (142, 207, 63)), ((15.5, 41.5), (255, 214, 79)), ((48.5, 41.5), (255, 125, 199))]


def draw(size, maskable):
    s = 8
    W = size * s
    img = np.zeros((W, W, 4), np.uint8)
    k = W / 64.0
    if maskable:                                     # full bleed
        img[:] = (*BG, 255)
        k *= 0.72
        off = W * (1 - 0.72) / 2
    else:
        r = int(14 * k)
        cv2.rectangle(img, (r, 0), (W - r, W), (*BG, 255), -1)
        cv2.rectangle(img, (0, r), (W, W - r), (*BG, 255), -1)
        for cx, cy in ((r, r), (W - r, r), (r, W - r), (W - r, W - r)):
            cv2.circle(img, (cx, cy), r, (*BG, 255), -1)
        off = 0.0
    P = lambda x, y: (int(off + x * k), int(off + y * k))
    cv2.circle(img, P(32, 32), int(19 * k), (*RING, 255), int(3 * k))
    for (x, y), _ in DOTS:
        cv2.line(img, P(32, 32), P(x, y), (*LINE, 255), int(3 * k), cv2.LINE_AA)
    for (x, y), colour in DOTS:
        cv2.circle(img, P(x, y), int(6 * k), (*colour, 255), -1, cv2.LINE_AA)
    cv2.circle(img, P(32, 32), int(6.5 * k), (66, 185, 245, 255), -1, cv2.LINE_AA)
    return cv2.resize(img, (size, size), interpolation=cv2.INTER_AREA)


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, size, maskable in (("icon-192.png", 192, False), ("icon-512.png", 512, False),
                                 ("icon-maskable-512.png", 512, True)):
        cv2.imwrite(os.path.join(OUT, name), draw(size, maskable))
        print(name)


if __name__ == "__main__":
    main()

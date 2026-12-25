import { describe, expect, it } from "vitest";
import { describeDevice, originOf } from "./devices.js";

describe("describeDevice", () => {
  it("names the browser and system a person would recognise", () => {
    const d = (ua: string) => describeDevice(ua);
    expect(d("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")).toEqual({ browser: "Chrome", os: "macOS" });
    expect(d("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0")).toEqual({
      browser: "Edge",
      os: "Windows",
    });
    expect(d("Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0")).toEqual({ browser: "Firefox", os: "Linux" });
    expect(d("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1")).toEqual({
      browser: "Safari",
      os: "iOS",
    });
    expect(d("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36")).toEqual({
      browser: "Chrome",
      os: "Android",
    });
    expect(d("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1")).toEqual({
      browser: "Chrome",
      os: "iOS",
    });
  });

  it("says nothing it does not know", () => {
    expect(describeDevice(null)).toEqual({ browser: null, os: null });
    expect(describeDevice("curl/8.7.1")).toEqual({ browser: null, os: null });
  });
});

describe("originOf", () => {
  it("keeps a public address and marks loopback and private ones as the local network", () => {
    expect(originOf("203.0.113.7")).toEqual({ ip: "203.0.113.7", local: false });
    expect(originOf("::ffff:198.51.100.2")).toEqual({ ip: "198.51.100.2", local: false });
    for (const ip of ["127.0.0.1", "::1", "10.1.2.3", "192.168.1.20", "172.16.0.9", "172.31.255.1", "fd12:3456::1", "fe80::1"]) expect(originOf(ip).local, ip).toBe(true);
    expect(originOf("172.32.0.1").local).toBe(false);
    expect(originOf(null)).toEqual({ ip: null, local: false });
  });
});

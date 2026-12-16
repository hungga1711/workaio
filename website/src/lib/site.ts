// One place for the links the landing page and the docs share.
export const SITE = {
  name: "Workaio",
  url: "https://workaio.hungga1711.dev",
  demo: "https://workaio.hungga1711.dev/live-demo",
  repo: "https://github.com/hungga1711/workaio",
  image: "ghcr.io/hungga1711/workaio",
  version: "1.1.0",
  license: "MIT",
  install: "curl -fsSL https://raw.githubusercontent.com/hungga1711/workaio/main/infra/production/install.sh | sh",
};

export const repoFile = (path: string) => `${SITE.repo}/blob/main/${path}`;

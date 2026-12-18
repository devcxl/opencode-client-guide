import { defineConfig, type DefaultTheme } from "vitepress"
import { withMermaid } from "vitepress-plugin-mermaid"

const guide = (file: string, text: string): DefaultTheme.SidebarItem => ({
  text,
  link: `/guide/${file}`,
})

const sidebar: DefaultTheme.SidebarItem[] = [
  {
    text: "开始",
    items: [
      guide("01-mental-model", "01 心智模型"),
      guide("02-quickstart", "02 快速上手"),
      guide("03-client-and-requests", "03 客户端与请求"),
      guide("04-locations", "04 Location 与作用域"),
    ],
  },
  {
    text: "核心：会话与执行",
    items: [
      guide("05-sessions", "05 会话"),
      guide("06-prompt-and-execution", "06 发送消息与执行"),
      guide("07-events", "07 事件流"),
      guide("08-messages", "08 消息与转录"),
      guide("09-human-in-the-loop", "09 权限与表单"),
    ],
  },
  {
    text: "周边能力",
    items: [
      guide("10-catalog-models-agents-commands", "10 目录数据"),
      guide("11-files-vcs-shell-pty", "11 文件 / VCS / Shell / PTY"),
      guide("12-local-service", "12 本机服务生命周期"),
    ],
  },
  {
    text: "进阶入口",
    items: [
      guide("13-effect-client", "13 Effect 客户端"),
      guide("14-solid-client", "14 Solid 客户端"),
      guide("15-rpc-and-mcp", "15 RPC 与客户端 MCP"),
      guide("16-experimental-and-longtail", "16 实验性与长尾 API"),
    ],
  },
  {
    text: "实战与查阅",
    items: [
      guide("17-recipes", "17 常见任务配方"),
      guide("18-pitfalls", "18 踩坑与排障"),
      guide("19-cheatsheet", "19 速查表"),
    ],
  },
  {
    text: "参考",
    items: [
      { text: "可运行示例", link: "/examples" },
      { text: "API 地图", link: "/reference/api-map" },
      { text: "事件清单", link: "/reference/events" },
      { text: "验证记录", link: "/reference/verification" },
    ],
  },
]

const nav: DefaultTheme.NavItem[] = [
  { text: "首页", link: "/" },
  { text: "快速上手", link: "/guide/02-quickstart" },
  {
    text: "学习指南",
    items: [
      { text: "01 心智模型", link: "/guide/01-mental-model" },
      { text: "06 发送消息与执行", link: "/guide/06-prompt-and-execution" },
      { text: "07 事件流", link: "/guide/07-events" },
      { text: "09 权限与表单", link: "/guide/09-human-in-the-loop" },
      { text: "17 实战配方", link: "/guide/17-recipes" },
      { text: "19 速查表", link: "/guide/19-cheatsheet" },
    ],
  },
  {
    text: "进阶入口",
    items: [
      { text: "13 Effect 客户端", link: "/guide/13-effect-client" },
      { text: "14 Solid 客户端", link: "/guide/14-solid-client" },
      { text: "15 RPC 与客户端 MCP", link: "/guide/15-rpc-and-mcp" },
      { text: "16 实验性与长尾 API", link: "/guide/16-experimental-and-longtail" },
    ],
  },
  {
    text: "参考",
    items: [
      { text: "可运行示例", link: "/examples" },
      { text: "API 地图", link: "/reference/api-map" },
      { text: "事件清单", link: "/reference/events" },
      { text: "验证记录", link: "/reference/verification" },
    ],
  },
]

export default withMermaid(
  defineConfig({
    title: "OpenCode v2 Client SDK 指南",
    description:
      "基于 @opencode/client 2.4.5 与 opencode v2.5.1 实测的中文指南：由浅入深掌握 OpenCode v2 客户端开发",
    lang: "zh-CN",
    // GitHub Pages 项目站点：https://devcxl.github.io/opencode-client-guide/
    base: "/opencode-client-guide/",
    cleanUrls: true,
    head: [["link", { rel: "icon", type: "image/svg+xml", href: "/opencode-client-guide/favicon.svg" }]],

    themeConfig: {
      logo: "/logo.svg",

      nav,
      sidebar,

      outline: {
        level: [2, 3],
        label: "本页目录",
      },

      docFooter: {
        prev: "上一篇",
        next: "下一篇",
      },

      returnToTopLabel: "回到顶部",
      sidebarMenuLabel: "菜单",
      darkModeSwitchLabel: "主题",
      lightModeSwitchTitle: "切换到浅色模式",
      darkModeSwitchTitle: "切换到深色模式",

      search: {
        provider: "local",
        options: {
          translations: {
            button: {
              buttonText: "搜索文档",
              buttonAriaLabel: "搜索文档",
            },
            modal: {
              displayDetails: "显示详情",
              noResultsText: "未找到相关结果",
              resetButtonTitle: "清除查询条件",
              footer: {
                selectText: "选择",
                navigateText: "切换",
                closeText: "关闭",
              },
            },
          },
        },
      },
    },
  }),
)

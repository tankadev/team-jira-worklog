/**
 * The catalogue of optional modules.
 *
 * One manifest per module, and nothing here touches the database — so this file
 * is safe to import from client components (the Settings toggles and the nav
 * both read it directly). Adding a module is adding an entry plus its route
 * under `app/m/<id>/`; nav, Settings and the route guard all derive from here.
 */
export type ModuleId =
  | 'progress'
  | 'team-progress'
  | 'self-review'
  | 'ios-publish'
  | 'releases'
  | 'sdk-release'
  | 'code-review'
  | 'csv-import'

export interface ModuleManifest {
  id: ModuleId
  name: string
  /** Emoji shown in nav and the Settings list. */
  icon: string
  description: string
  nav: { href: string; label: string }
  /** 'ready' = built; 'wip' = registered but the route is still a placeholder. */
  status: 'ready' | 'wip'
  /** Names the SQLite tables the module owns, shown as a hint in Settings. */
  tables?: string[]
  /** Short note when the module needs configuration before it works. */
  configHint?: string
}

export const MODULES: ModuleManifest[] = [
  {
    id: 'progress',
    name: 'Feature report',
    icon: '📈',
    description:
      'Ghi tiến độ feature theo Document / Implement / Fix, xuất text đúng mẫu để gửi group.',
    nav: { href: '/m/progress', label: 'Feature report' },
    status: 'ready',
    tables: ['progress_reports', 'progress_items'],
  },
  {
    id: 'team-progress',
    name: 'Tiến độ team',
    icon: '📊',
    description:
      'Tổng hợp tiến độ theo epic cho một nền tảng (Web/Desktop, iOS, BE…): tick epic/task liên quan, xem % implement, bug đã fix x/y, trạng thái từng môi trường; lấy PR đã merge lên ctalk/develop · develop · staging từ GitHub; dựng báo cáo theo template sửa được, nhờ AI soạn báo cáo rồi Copy.',
    nav: { href: '/m/team-progress', label: 'Tiến độ team' },
    status: 'ready',
    configHint: 'GitHub token + repo cho phần deploy · Google API key cho AI',
  },
  {
    id: 'self-review',
    name: 'Đánh giá cá nhân',
    icon: '🏅',
    description:
      'Tổng hợp subtask của bạn theo từng sprint: point đã Done trên tổng point, số task 1 / 2 / 3 point, giờ cho mỗi point — có biểu đồ để so các sprint với nhau.',
    nav: { href: '/m/self-review', label: 'Đánh giá cá nhân' },
    status: 'ready',
  },
  {
    id: 'ios-publish',
    name: 'iOS publish',
    icon: '🍎',
    description:
      'Submit build đã upload lên TestFlight external testing qua App Store Connect API — khỏi vào TestFlight bấm tay.',
    nav: { href: '/m/ios-publish', label: 'iOS publish' },
    status: 'ready',
    tables: ['ios_publish_log'],
    configHint: 'cần issuer · key · .p8',
  },
  {
    id: 'sdk-release',
    name: 'Release SDK',
    icon: '📦',
    description:
      'Chạy lệnh release iOS SDK ngay trong app: gợi ý tên version từ nhánh và lịch sử release, fetch + chuyển nhánh + fast-forward main, rồi theo dõi log tới lúc xong. Trong lúc build có canh remote — ai đó release trước thì dừng sớm thay vì mất 40 phút; hỏng rồi thì chỉ ra từng bước dọn.',
    nav: { href: '/m/sdk-release', label: 'Release SDK' },
    status: 'ready',
    tables: ['sdk_release_run'],
    configHint: 'cần đường dẫn 2 repo · ~/.netrc',
  },
  {
    id: 'releases',
    name: 'Releases',
    icon: '🚀',
    description:
      'Task của nhiều team đang ở môi trường nào — bảng Kanban theo môi trường, nhập tay.',
    nav: { href: '/m/releases', label: 'Releases' },
    status: 'ready',
    tables: ['release_tasks'],
  },
  {
    id: 'code-review',
    name: 'Code review',
    icon: '🔍',
    description:
      'Nhờ Claude Code trên máy review PR GitHub và tài liệu PDF: chạy nhiều PR song song, mỗi PR một worktree riêng; member sửa xong thì "Review tiếp" để biết điểm nào đã sửa. Comment viết sẵn tiếng Việt, bấm Copy là dán vào PR.',
    nav: { href: '/m/code-review', label: 'Code review' },
    status: 'ready',
    tables: ['review_items', 'review_rounds', 'review_findings'],
    configHint: 'cần Claude Code CLI đã đăng nhập · clone repo',
  },
  {
    id: 'csv-import',
    name: 'Import CSV',
    icon: '📥',
    description:
      'Tạo hàng loạt task cha kèm subtask trên Jira từ file CSV breakdown: xem dạng cây, bỏ check hoặc sửa tên / mô tả / point từng dòng, rồi bấm Tạo trên từng task cha. Phần đang review được giữ lại khi tải lại trang.',
    nav: { href: '/m/csv-import', label: 'Import CSV' },
    status: 'ready',
    tables: ['csv_imports', 'csv_import_rows'],
  },
]

export function getModule(id: string): ModuleManifest | undefined {
  return MODULES.find((m) => m.id === id)
}

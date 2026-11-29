import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Brain, CalendarDays, Frame, Globe2, Layers, MessagesSquare, Network, Plus, ReceiptText,
  Settings, Sparkles, User, Users, Workflow, Moon, Wrench,
  FlaskConical,
} from 'lucide-react'
import CommandPalette from './CommandPalette.jsx'
import { useApp } from '../lib/app-context.jsx'
import { listBuiltinLabs } from '../components/labs/registry.js'

// 命令面板的数据装配层。
// 单独成一个组件，是为了让 Shell 不去订阅 conversations/notes 这些高频数据——
// 面板自己订阅，它的重渲染不影响主界面。
export default function CommandPaletteHost({ onNavigate }) {
  const { notes, cards, conversations, teams, skills, plugins } = useApp()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    const onOpen = () => setOpen(true)
    window.addEventListener('coisle:palette', onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('coisle:palette', onOpen)
    }
  }, [])

  const go = useCallback((view, payload) => () => onNavigate?.(view, payload), [onNavigate])
  const close = useCallback(() => setOpen(false), [])

  const sources = useMemo(() => {
    const nav = [
      { id: 'chat', label: '对话', hint: '工作台', icon: MessagesSquare, run: go('chat') },
      { id: 'vault', label: '笔记与图谱', hint: '知识库', icon: Network, run: go('vault') },
      { id: 'canvas', label: '画布', hint: '自由绘制', icon: Frame, run: go('canvas') },
      { id: 'mindmap', label: '思维导图', hint: '大纲 / 导图', icon: Brain, run: go('mindmap') },
      { id: 'cards', label: '闪卡', hint: '间隔复习', icon: Layers, run: go('cards') },
      { id: 'workflows', label: '工作流', hint: '自动化', icon: Workflow, run: go('workflows') },
      { id: 'plan', label: '伴学计划', hint: '日程', icon: CalendarDays, run: go('plan') },
      { id: 'teams', label: '专家团', hint: '多智能体', icon: Users, run: go('teams') },
      { id: 'community', label: '知识社区', hint: '公开', icon: Globe2, run: go('community') },
      { id: 'receipt', label: '学习回执', hint: '复盘', icon: ReceiptText, run: go('receipt') },
      { id: 'settings', label: '设置', hint: '模型与 API', icon: Settings, run: go('settings') },
      { id: 'profile', label: '个人主页', hint: '成长', icon: User, run: go('profile') },
    ]

    const actions = [
      { id: 'new-chat', label: '新建对话', hint: '⌘⇧O', icon: Plus, run: go('chat', { newChat: true }) },
      {
        id: 'theme',
        label: '切换深色 / 浅色',
        hint: '外观',
        icon: Moon,
        run: () => {
          const cur = document.documentElement.getAttribute('data-theme') || 'light'
          document.documentElement.setAttribute('data-theme', cur === 'light' ? 'dark' : 'light')
          window.dispatchEvent(new CustomEvent('coisle:theme-toggled'))
        },
      },
      { id: 'skill', label: '管理技能', hint: `${(skills || []).length} 个`, icon: Sparkles, run: go('settings') },
      { id: 'plugin', label: '管理插件', hint: `${(plugins || []).length} 个`, icon: Wrench, run: go('settings') },
    ]

    const convs = (Array.isArray(conversations) ? conversations : []).slice(0, 40).map((c) => ({
      id: c.id,
      label: c.title || '未命名对话',
      hint: '对话',
      icon: MessagesSquare,
      keywords: c.preview || '',
      run: () => {
        onNavigate?.('chat')
        requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('coisle:open-conversation', { detail: { id: c.id } })))
      },
    }))

    const vaultNotes = (Array.isArray(notes) ? notes : []).slice(0, 60).map((n) => ({
      id: n.path,
      label: n.title || n.name || n.path,
      hint: n.folder || '笔记',
      icon: Network,
      keywords: `${n.path} ${(n.tags || []).join(' ')}`,
      run: go('vault', { path: n.path }),
    }))

    const cardItems = (Array.isArray(cards?.items) ? cards.items : []).slice(0, 60).map((c) => ({
      id: c.id,
      label: c.front || c.title || c.question || '闪卡',
      hint: '闪卡',
      icon: Layers,
      keywords: c.back || '',
      run: go('cards', { focus: c.id }),
    }))

    const teamList = (Array.isArray(teams?.teams) ? teams.teams : []).slice(0, 30).map((t) => ({
      id: t.id,
      label: t.name || '专家团',
      hint: `${(t.members || []).length} 位成员`,
      icon: Users,
      keywords: t.desc || t.description || '',
      run: go('teams', { teamId: t.id }),
    }))

    // 实验：新用户根本不知道有实验，所以放进搜索里，随搜随开。
    const labItems = listBuiltinLabs().map((lab) => ({
      id: `lab:${lab.id}`,
      label: lab.title || lab.id,
      hint: '交互实验',
      icon: FlaskConical,
      keywords: `${lab.subtitle || ''} ${lab.derive || ''} 实验 lab`,
      run: () => {
        onNavigate?.('chat')
        requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('coisle:open-lab', { detail: { id: lab.id } })))
      },
    }))

    return [
      { title: '命令', items: actions, limit: 8 },
      { title: '实验', items: labItems, limit: 4 },
      { title: '前往', items: nav, limit: 12 },
      { title: '对话', items: convs, limit: 6 },
      { title: '笔记', items: vaultNotes, limit: 6 },
      { title: '闪卡', items: cardItems, limit: 5 },
      { title: '专家团', items: teamList, limit: 5 },
    ]
  }, [cards, conversations, go, notes, onNavigate, plugins, skills, teams])

  return (
    <CommandPalette
      open={open}
      onClose={close}
      sources={sources}
      onEmpty={(query) => {
        onNavigate?.('chat', { prompt: query })
      }}
    />
  )
}
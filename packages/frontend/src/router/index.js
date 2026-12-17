import { createRouter, createWebHistory } from 'vue-router'

export const constantRoutes = [
  {
    path: '/batch',
    component: () => import('@/views/library/index.vue'),
  },
  {
    path: '/batch/run/:id',
    component: () => import('@/views/batch/index.vue'),
  },
  {
    path: '/batch/detail',
    component: () => import('@/views/batch/detail.vue'),
  },
  {
    path: '/',
    redirect: '/batch',
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/batch',
  },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: constantRoutes,
})

export default router

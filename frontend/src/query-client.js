import {QueryClient} from '@tanstack/react-query';

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: 'always',
        refetchOnWindowFocus: true,
        retry: (failureCount, error) => {
          const status = error?.status;
          return failureCount < 1 && !(status >= 400 && status < 500);
        },
      },
      mutations: {networkMode: 'always', retry: false},
    },
  });
}

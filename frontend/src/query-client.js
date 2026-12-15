import {QueryCache, QueryClient} from '@tanstack/react-query';

export function createQueryClient() {
  return new QueryClient({
    queryCache: new QueryCache({
      onError(error, query) {
        // 접근이 거부되거나 삭제된 상세는 다음 재조회가 일시적으로 실패해도 다시 보여 주지 않는다.
        if (['application', 'interview'].includes(query.queryKey[0]) && [403, 404].includes(error?.status)) {
          query.setState({data: undefined, dataUpdatedAt: 0});
        }
      },
    }),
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

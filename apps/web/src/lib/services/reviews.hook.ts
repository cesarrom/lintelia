import { useQuery, useMutation, UseQueryOptions, UseMutationOptions, QueryKey } from '@tanstack/react-query';
import type {
  ReviewRecord,
  GetReviewsRequest,
  UpdateReviewsRequest,
  ApproveReviewRequest,
  RejectReviewRequest,
  RequestAdditionalDataRequest,
  CreateReviewRequest,
} from '@repo/lintelia/schemas';
import { useAxios } from './axios';

const API_BASE_URL = import.meta.env.VITE_FILES_API_BASE_URL;

interface GetAssignedReviewsArgs {
  userId: string;
}

interface GetReviewArgs {
  id: string;
}

interface AssignReviewArgs {
  id: string;
  assigneeId: string;
}

export const useReviewsCreateReviewMutation = (
  options?: UseMutationOptions<ReviewRecord, Error, CreateReviewRequest>
) => {
  const { axios } = useAxios();
  return useMutation<ReviewRecord, Error, CreateReviewRequest>({
    mutationFn: async (args: CreateReviewRequest): Promise<ReviewRecord> => {
      const response = await axios.post(`${API_BASE_URL}/reviews`, args, {
        headers: {
          'Content-Type': 'application/json',
        },
      });
      return response.data;
    },
    ...options,
  });
};

export const useReviewsGetReviewsQuery = (
  args?: GetReviewsRequest,
  options?: Omit<UseQueryOptions<ReviewRecord[], Error, ReviewRecord[], QueryKey>, 'queryKey' | 'queryFn'>
) => {
  const { axios, ready } = useAxios();
  return useQuery<ReviewRecord[], Error, ReviewRecord[], QueryKey>({
    queryKey: ['reviews', 'getReviews', args || {}] as const,
    queryFn: async (): Promise<ReviewRecord[]> => {
      const response = await axios.get(`${API_BASE_URL}/reviews`, {
        params: args,
        headers: {
          'Content-Type': 'application/json',
        },
      });
      return response.data;
    },
    enabled: ready && options?.enabled !== false,
    ...options,
  });
};

export const useReviewsGetAssignedReviewsQuery = (
  args: GetAssignedReviewsArgs,
  options?: Omit<UseQueryOptions<ReviewRecord[], Error, ReviewRecord[], QueryKey>, 'queryKey' | 'queryFn'>
) => {
  const { userId } = args;
  const { axios, ready } = useAxios();
  return useQuery<ReviewRecord[], Error, ReviewRecord[], QueryKey>({
    queryKey: ['reviews', 'getAssignedReviews', userId] as const,
    queryFn: async (): Promise<ReviewRecord[]> => {
      const response = await axios.get(`${API_BASE_URL}/reviews/assignees/${userId}`, {
        headers: {
          'Content-Type': 'application/json',
        },
      });
      return response.data;
    },
    enabled: ready && !!userId && options?.enabled !== false,
    ...options,
  });
};

export const useReviewsGetReviewQuery = (
  args: GetReviewArgs,
  options?: Omit<UseQueryOptions<ReviewRecord | null, Error, ReviewRecord | null, QueryKey>, 'queryKey' | 'queryFn'>
) => {
  const { id } = args;
  const { axios, ready } = useAxios();
  return useQuery<ReviewRecord | null, Error, ReviewRecord | null, QueryKey>({
    queryKey: ['reviews', 'getReview', id] as const,
    queryFn: async (): Promise<ReviewRecord | null> => {
      const response = await axios.get(`${API_BASE_URL}/reviews/${id}`, {
        headers: {
          'Content-Type': 'application/json',
        },
      });
      return response.status === 404 ? null : response.data;
    },
    enabled: ready && !!id && options?.enabled !== false,
    ...options,
  });
};

export const useReviewsAssignReviewMutation = (
  options?: UseMutationOptions<ReviewRecord, Error, AssignReviewArgs>
) => {
  const { axios } = useAxios();
  return useMutation<ReviewRecord, Error, AssignReviewArgs>({
    mutationFn: async (args: AssignReviewArgs) => {
      const response = await axios.patch(`${API_BASE_URL}/reviews/${args.id}/assignees/${args.assigneeId}`, {}, {
        headers: {
          'Content-Type': 'application/json',
        },
      });
      return response.data;
    },
    ...options,
  });
};

export const useReviewsUpdateReviewMutation = (
  options?: UseMutationOptions<ReviewRecord, Error, UpdateReviewsRequest>
) => {
  const { axios } = useAxios();
  return useMutation<ReviewRecord, Error, UpdateReviewsRequest>({
    mutationFn: async (args: UpdateReviewsRequest) => {
      const { id, ...bodyData } = args;
      const response = await axios.put(`${API_BASE_URL}/reviews/${id}`, bodyData, {
        headers: {
          'Content-Type': 'application/json',
        },
      });
      return response.data;
    },
    ...options,
  });
};

export const useReviewsApproveReviewMutation = (
  options?: UseMutationOptions<ReviewRecord, Error, ApproveReviewRequest>
) => {
  const { axios } = useAxios();
  return useMutation<ReviewRecord, Error, ApproveReviewRequest>({
    mutationFn: async (args: ApproveReviewRequest) => {
      const { id, ...bodyData } = args;
      const response = await axios.patch(`${API_BASE_URL}/reviews/${id}/approve`, bodyData, {
        headers: {
          'Content-Type': 'application/json',
        },
      });
      return response.data;
    },
    ...options,
  });
};

export const useReviewsRejectReviewMutation = (
  options?: UseMutationOptions<ReviewRecord, Error, RejectReviewRequest>
) => {
  const { axios } = useAxios();
  return useMutation<ReviewRecord, Error, RejectReviewRequest>({
    mutationFn: async (args: RejectReviewRequest) => {
      const { id, ...bodyData } = args;
      const response = await axios.patch(`${API_BASE_URL}/reviews/${id}/reject`, bodyData, {
        headers: {
          'Content-Type': 'application/json',
        },
      });
      return response.data;
    },
    ...options,
  });
};

export const useReviewsRequestAdditionalDataMutation = (
  options?: UseMutationOptions<ReviewRecord, Error, RequestAdditionalDataRequest>
) => {
  const { axios } = useAxios();
  return useMutation<ReviewRecord, Error, RequestAdditionalDataRequest>({
    mutationFn: async (args: RequestAdditionalDataRequest) => {
      const { id, ...bodyData } = args;
      const response = await axios.post(`${API_BASE_URL}/reviews/${id}/additional-data`, bodyData, {
        headers: {
          'Content-Type': 'application/json',
        },
      });
      return response.data;
    },
    ...options,
  });
};
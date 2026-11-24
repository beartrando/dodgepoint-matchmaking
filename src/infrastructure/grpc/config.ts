export const grpcConfig = {
    port: Number(process.env.GRPC_PORT ?? 50051),

    serviceOrchestrationUrl: process.env.SERVICE_ORCHESTRATION_URL ?? 'orchestration:50051',
};

export default grpcConfig;

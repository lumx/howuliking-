package app.howuliking.notifications;

import java.util.List;

interface PushGateway {
    enum Outcome { ACCEPTED, INVALID_DEVICE, REJECTED, RETRY }
    interface PreparedBatch {
        List<Outcome> send();
    }

    PreparedBatch prepare(List<PushQueue.Delivery> jobs);
}

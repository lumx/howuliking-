package app.howuliking;

import java.util.UUID;

import app.howuliking.generated.api.DataExportsApi;
import app.howuliking.generated.model.DataExportStatus;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
class DataExportsController implements DataExportsApi {
    private final DataExports exports;

    DataExportsController(DataExports exports) {
        this.exports = exports;
    }

    @Override
    public ResponseEntity<DataExportStatus> getDataExport() {
        return ResponseEntity.ok().cacheControl(DataExports.privateResponse()).body(exports.latest(CurrentAccount.id()));
    }

    @Override
    public ResponseEntity<DataExportStatus> requestDataExport() {
        return ResponseEntity.status(HttpStatus.ACCEPTED).cacheControl(DataExports.privateResponse())
                .body(exports.request(CurrentAccount.id()));
    }

    @Override
    public ResponseEntity<DataExportStatus> resendDataExportEmail(UUID id) {
        return ResponseEntity.accepted().cacheControl(DataExports.privateResponse())
                .body(exports.resend(CurrentAccount.id(), id));
    }

    @Override
    public ResponseEntity<Void> recordDataExportLinkOpen(UUID id, String xDataExportToken) {
        exports.recordLinkOpen(id, CurrentAccount.id(), xDataExportToken);
        return ResponseEntity.noContent().cacheControl(DataExports.privateResponse()).build();
    }

    @Override
    public ResponseEntity<Resource> downloadDataExport(UUID id, String xDataExportToken) {
        return exports.download(id, CurrentAccount.id(), xDataExportToken);
    }
}

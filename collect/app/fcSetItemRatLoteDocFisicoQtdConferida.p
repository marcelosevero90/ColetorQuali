{utp/ut-api.i}
{utp/ut-api-utils.i}
{utp/ut-api-action.i pi-find PUT /~*}
{utp/ut-api-notfound.i}

&IF "{&EMSFND_VERSION}" >= "1.00" &THEN
    {include/i-license-manager.i fcSetItemRatLoteDocFisicoQtdConferida MCE}
&ENDIF

{include/i-freeac.i}

DEFINE TEMP-TABLE tt-rat-lote-integra NO-UNDO
    FIELD nroDocto          AS CHAR
    FIELD serieDocto        AS CHAR
    FIELD codEmitente       AS INT
    FIELD tipoNota          AS INT
    FIELD sequencia         AS INT
    FIELD codDepos          AS CHAR
    FIELD lote              AS CHAR
    FIELD dtValiLote        AS DATE
    FIELD codLocaliz        AS CHAR
    FIELD codRefer          AS CHAR
    FIELD quantidade        AS DEC
    FIELD quantConf         AS DEC.

PROCEDURE pi-find:
    
    DEFINE INPUT  PARAM jsonInput   AS JsonObject   NO-UNDO.
    DEFINE OUTPUT PARAM jsonOutput  AS JsonObject   NO-UNDO.

    DEFINE VAR oJsonPayloadObject   AS JsonObject   NO-UNDO.
    DEFINE VAR aJsonPayloadArray    AS JsonArray    NO-UNDO.
    DEFINE VAR iContPayload         AS INTEGER      NO-UNDO.

    define var c-aux        AS CHAR         NO-UNDO.
    define var c-erros      AS CHAR         NO-UNDO.
    
    /*define var c-nro-docto          AS CHAR         NO-UNDO.
    define var c-serie-docto        AS CHAR         NO-UNDO.
    define var i-cod-emit           AS INT          NO-UNDO.
    define var i-tp-nota            AS INT          NO-UNDO.
    define var i-sequencia          AS INT          NO-UNDO.
    define var i-cont-rat-lote      AS INT          NO-UNDO.*/
    define var d-qt-conf            AS DEC          NO-UNDO.
    define var de-qtd-rat-lote      AS DEC          NO-UNDO.
    define var de-qtd-rat-ordem     AS DEC          NO-UNDO.
    define var de-qtd-aux           AS DEC          NO-UNDO. 

    // Criacao do Retorno 
    DEFINE VAR oJsonArray      AS JsonArray  NO-UNDO.
    DEFINE VAR oJsonOutput     AS JsonObject NO-UNDO.
    DEFINE VAR l-erro-tx       AS LOGICAL    NO-UNDO.
    DEFINE VAR c-erro-tx       AS CHARACTER  NO-UNDO.
    DEFINE VAR de-qtd-esperada AS DECIMAL    NO-UNDO.
    DEFINE VAR c-nro-docto     AS CHARACTER  NO-UNDO.
    DEFINE VAR c-serie-docto   AS CHARACTER  NO-UNDO.
    DEFINE VAR i-cod-emit      AS INTEGER    NO-UNDO.
    DEFINE VAR i-tp-nota       AS INTEGER    NO-UNDO.
    DEFINE VAR i-sequencia     AS INTEGER    NO-UNDO.

    DEFINE BUFFER bf-it-chk FOR it-doc-fisico.
                                    
    
    /*bloco:
    DO ON ERROR UNDO, RETURN 'NOK'
       ON STOP  UNDO, RETURN 'NOK'.*/

       
        EMPTY TEMP-TABLE tt-rat-lote-integra.
        EMPTY TEMP-TABLE RowErrors.
       
        aJsonPayloadArray = NEW JsonArray().
        aJsonPayloadArray = jsonInput:getJSONArray("payload") NO-ERROR.

        IF aJsonPayloadArray:LENGTH = 0 THEN DO:
             oJsonPayloadObject = CAST(jsonInput:getJSONObject("payload"), "JSONObject") NO-ERROR. 
             aJsonPayloadArray:ADD(oJsonPayloadObject). 
        END.
        IF NOT TYPE-OF(aJsonPayloadArray, JsonArray) THEN DO:
            RUN setErrorResponse('ParÉmetro N∆o Ç Array', OUTPUT jsonOutput).
            RETURN 'NOK'. 
        END.
        DO iContPayload = 1 TO aJsonPayloadArray:LENGTH ON ERROR UNDO, LEAVE:
            //-- Cabecalho
            oJsonPayloadObject = aJsonPayloadArray:GetJsonObject(iContPayload).            
                           
            CREATE tt-rat-lote-integra.
            ASSIGN tt-rat-lote-integra.nroDocto          = oJsonPayloadObject:GetCharacter("nroDocto")
                   tt-rat-lote-integra.serieDocto        = oJsonPayloadObject:GetCharacter("serieDocto")
                   tt-rat-lote-integra.codEmitente       = oJsonPayloadObject:GetInteger("codEmitente")
                   tt-rat-lote-integra.tipoNota          = oJsonPayloadObject:GetInteger("tipoNota")
                   tt-rat-lote-integra.sequencia         = oJsonPayloadObject:GetInteger("sequencia")
                   tt-rat-lote-integra.codDepos          = oJsonPayloadObject:GetCharacter("codDepos")
                   tt-rat-lote-integra.lote              = IF oJsonPayloadObject:Has("lote") AND NOT oJsonPayloadObject:IsNull("lote") THEN oJsonPayloadObject:GetCharacter("lote") ELSE ""
                   tt-rat-lote-integra.codLocaliz        = IF oJsonPayloadObject:Has("codLocaliz") AND NOT oJsonPayloadObject:IsNull("codLocaliz") THEN oJsonPayloadObject:GetCharacter("codLocaliz") ELSE ""
                   tt-rat-lote-integra.codRefer          = IF oJsonPayloadObject:Has("codRefer") AND NOT oJsonPayloadObject:IsNull("codRefer") THEN oJsonPayloadObject:GetCharacter("codRefer") ELSE ""
                   tt-rat-lote-integra.quantidade        = oJsonPayloadObject:GetDecimal("quantidade")
                   tt-rat-lote-integra.quantConf         = IF oJsonPayloadObject:Has("quantConf") AND NOT oJsonPayloadObject:IsNull("quantConf") THEN oJsonPayloadObject:GetDecimal("quantConf") ELSE 0
                   tt-rat-lote-integra.dtValiLote        = ?.

            IF oJsonPayloadObject:Has("dtValiLote") AND NOT oJsonPayloadObject:IsNull("dtValiLote") THEN
                ASSIGN tt-rat-lote-integra.dtValiLote = oJsonPayloadObject:GetDate("dtValiLote") NO-ERROR.
        END.
        
        /*jsonOutput = NEW JsonObject().
        jsonOutput:ADD('detailedMessage',   'teste').
        jsonOutput:ADD('code',              '0').
        jsonOutput:ADD('message',           c-aux).
        jsonOutput:ADD('quantConf',         IF AVAIL bf-it-chk THEN bf-it-chk.quant-conf ELSE de-qtd-esperada).
        jsonOutput:ADD('type',              'OK').           */
        
        
        ASSIGN oJsonArray  = NEW JsonArray()
               oJsonOutput = NEW JsonObject().        
        
        FOR EACH tt-rat-lote-integra:        
        
            FIND FIRST doc-fisico NO-LOCK
                WHERE doc-fisico.serie-docto    = tt-rat-lote-integra.serieDocto
                  AND doc-fisico.nro-docto      = tt-rat-lote-integra.nroDocto
                  AND doc-fisico.cod-emitente   = tt-rat-lote-integra.codEmitente
                  AND doc-fisico.tipo-nota      = tt-rat-lote-integra.tipoNota               
                  NO-ERROR.
            IF NOT AVAIL doc-fisico THEN DO:        
        
                CREATE RowErrors.
                ASSIGN RowErrors.ErrorNumber      = 17006
                       RowErrors.ErrorDescription = "Doc Fisico " + STRING(tt-rat-lote-integra.nroDocto) 
                                                  + ' - ' + tt-rat-lote-integra.serieDocto + ' - ' + STRING(tt-rat-lote-integra.codEmitente) + ' n∆o encontrado!' 
                       RowErrors.ErrorHelp        = RowErrors.ErrorDescription
                       RowErrors.ErrorSubType     = "ERROR".
                                                     
            END.        
        
            FIND FIRST it-doc-fisico NO-LOCK
                WHERE it-doc-fisico.serie-docto    = tt-rat-lote-integra.serieDocto
                  AND it-doc-fisico.nro-docto      = tt-rat-lote-integra.nroDocto
                  AND it-doc-fisico.cod-emitente   = tt-rat-lote-integra.codEmitente
                  AND it-doc-fisico.tipo-nota      = tt-rat-lote-integra.tipoNota 
                  AND it-doc-fisico.sequencia      = tt-rat-lote-integra.sequencia               
                  NO-ERROR.
            IF NOT AVAIL it-doc-fisico THEN DO:        
        
                CREATE RowErrors.
                ASSIGN RowErrors.ErrorNumber      = 17006
                       RowErrors.ErrorDescription = "Item Doc Fisico " + STRING(tt-rat-lote-integra.nroDocto) 
                                                  + ' - ' + tt-rat-lote-integra.serieDocto + ' - ' + STRING(tt-rat-lote-integra.codEmitente) + ' - Seq: ' + STRING(tt-rat-lote-integra.sequencia) + ' n∆o encontrado!' 
                       RowErrors.ErrorHelp        = RowErrors.ErrorDescription
                       RowErrors.ErrorSubType     = "ERROR".
                                                     
            END.
            ELSE DO:
            
                FIND FIRST ITEM NO-LOCK
                    WHERE ITEM.it-codigo = it-doc-fisico.it-codigo NO-ERROR.
                IF AVAIL ITEM THEN DO:
                    IF ITEM.tipo-con-est <> 3 THEN DO:
                        ASSIGN tt-rat-lote-integra.lote         = ''
                               tt-rat-lote-integra.dtValiLote   = ?.                                
                    END.
                END.
            END.
            
            FIND FIRST deposito NO-LOCK
                WHERE deposito.cod-depos    = tt-rat-lote-integra.codDepos NO-ERROR.
            IF NOT AVAIL deposito THEN DO:
                CREATE RowErrors.
                ASSIGN RowErrors.ErrorNumber      = 17006
                       RowErrors.ErrorDescription = "Dep¢sito " + tt-rat-lote-integra.codDepos + ' n∆o encontrado!' 
                       RowErrors.ErrorHelp        = RowErrors.ErrorDescription
                       RowErrors.ErrorSubType     = "ERROR".                
            END.
            
            FIND FIRST cademp.localizacao NO-LOCK
                WHERE localizacao.cod-estabel   = doc-fisico.cod-estabel
                  AND localizacao.cod-depos     = tt-rat-lote-integra.codDepos 
                  AND localizacao.cod-localiz   = tt-rat-lote-integra.codLocaliz                   
                  NO-ERROR.
            IF NOT AVAIL localizacao THEN DO:                
                CREATE RowErrors.
                ASSIGN RowErrors.ErrorNumber      = 17006
                       RowErrors.ErrorDescription = "Localizaá∆o " + tt-rat-lote-integra.codLocaliz + '/' + tt-rat-lote-integra.codDepos + '/' + doc-fisico.cod-estabel + ' n∆o encontrado!' 
                       RowErrors.ErrorHelp        = RowErrors.ErrorDescription
                       RowErrors.ErrorSubType     = "ERROR".                
            END.            
            
        END.
        
        IF CAN-FIND(FIRST RowErrors) THEN DO:
            ASSIGN c-erros = ''.
            FOR EACH RowErrors:
                ASSIGN c-erros = c-erros + RowErrors.ErrorDescription + '|'. 
            END.
            jsonOutput = NEW JsonObject().
            jsonOutput:ADD('detailedMessage',   c-erros).
            jsonOutput:ADD('code',              STRING(RowErrors.ErrorNumber)).
            jsonOutput:ADD('message',           c-erros).
            jsonOutput:ADD('type',              'ERROR').                   
            RETURN "OK".             
        END.
        
        ASSIGN l-erro-tx       = NO
               c-erro-tx       = ""
               de-qtd-esperada = 0
               c-nro-docto     = ""
               c-serie-docto   = ""
               i-cod-emit      = 0
               i-tp-nota       = 0
               i-sequencia     = 0.

        FIND FIRST tt-rat-lote-integra NO-ERROR.
        IF NOT AVAIL tt-rat-lote-integra THEN DO:
            jsonOutput = NEW JsonObject().
            jsonOutput:ADD('detailedMessage',   'Nenhum registro de rateio informado para atualizacao!').
            jsonOutput:ADD('code',              '17006').
            jsonOutput:ADD('message',           'Nenhum registro de rateio informado para atualizacao!').
            jsonOutput:ADD('type',              'ERROR').
            RETURN "OK".
        END.

        ASSIGN c-nro-docto   = tt-rat-lote-integra.nroDocto
               c-serie-docto = tt-rat-lote-integra.serieDocto
               i-cod-emit    = tt-rat-lote-integra.codEmitente
               i-tp-nota     = tt-rat-lote-integra.tipoNota
               i-sequencia   = tt-rat-lote-integra.sequencia.

        tx-bloco:
        DO TRANSACTION ON ERROR UNDO, LEAVE:

            FIND FIRST it-doc-fisico
                WHERE it-doc-fisico.serie-docto    = c-serie-docto
                  AND it-doc-fisico.nro-docto      = c-nro-docto
                  AND it-doc-fisico.cod-emitente   = i-cod-emit
                  AND it-doc-fisico.tipo-nota      = i-tp-nota
                  AND it-doc-fisico.sequencia      = i-sequencia
                EXCLUSIVE-LOCK NO-WAIT NO-ERROR.
            IF LOCKED it-doc-fisico THEN DO:
                ASSIGN l-erro-tx = YES
                       c-erro-tx = "Item da NF esta bloqueado por outro usuario (ex.: aberto no RE2001). Libere o registro e tente novamente!".
                UNDO, LEAVE.
            END.
            IF NOT AVAIL it-doc-fisico THEN DO:
                ASSIGN l-erro-tx = YES
                       c-erro-tx = "Item Doc Fisico nao encontrado para atualizacao!".
                UNDO, LEAVE.
            END.

            FOR EACH rat-lote EXCLUSIVE-LOCK
                WHERE rat-lote.nro-docto    = it-doc-fisico.nro-docto
                  AND rat-lote.serie-docto  = it-doc-fisico.serie-docto
                  AND rat-lote.cod-emitente = it-doc-fisico.cod-emitente
                  AND rat-lote.nat-operacao = ""
                  AND rat-lote.sequencia    = it-doc-fisico.sequencia
                  AND rat-lote.tipo-nota    = it-doc-fisico.tipo-nota
                  AND rat-lote.int-2        <> 3:
                DELETE rat-lote.
            END.
            RELEASE rat-lote NO-ERROR.

            ASSIGN de-qtd-rat-lote = 0.
            FOR EACH tt-rat-lote-integra:
                CREATE rat-lote.
                ASSIGN rat-lote.nro-docto    = tt-rat-lote-integra.nroDocto
                       rat-lote.serie-docto  = tt-rat-lote-integra.serieDocto
                       rat-lote.cod-emitente = tt-rat-lote-integra.codEmitente
                       rat-lote.nat-operacao = ""
                       rat-lote.sequencia    = tt-rat-lote-integra.sequencia
                       rat-lote.tipo-nota    = tt-rat-lote-integra.tipoNota
                       rat-lote.cod-depos    = tt-rat-lote-integra.codDepos
                       rat-lote.cod-localiz  = tt-rat-lote-integra.codLocaliz
                       rat-lote.lote         = tt-rat-lote-integra.lote
                       rat-lote.dt-vali-lote = tt-rat-lote-integra.dtValiLote
                       rat-lote.cod-refer    = tt-rat-lote-integra.codRefer
                       rat-lote.quantidade   = ROUND(tt-rat-lote-integra.quantidade, 4).

                ASSIGN de-qtd-rat-lote = de-qtd-rat-lote + rat-lote.quantidade.
            END.
            RELEASE rat-lote NO-ERROR.

            ASSIGN de-qtd-aux = if it-doc-fisico.quant-conf <> 0 then
                                    it-doc-fisico.quant-conf
                                else
                                    it-doc-fisico.quantidade.

            ASSIGN de-qtd-esperada          = ROUND(de-qtd-rat-lote, 4)
                   it-doc-fisico.quant-conf = de-qtd-esperada.

            IF it-doc-fisico.numero-ordem <> 0 THEN DO:
                FIND prazo-compra
                    WHERE prazo-compra.numero-ordem = it-doc-fisico.numero-ordem
                      AND prazo-compra.parcela      = it-doc-fisico.parcela
                    NO-LOCK NO-ERROR.
                IF AVAIL prazo-compra THEN DO:
                    RUN pi-aloca-ordem-cc ( NO, de-qtd-aux, ROWID(prazo-compra) ).
                    RUN pi-aloca-ordem-cc ( YES, it-doc-fisico.quant-conf, ROWID(prazo-compra) ).
                END.
            END.

            /* Alocacao do Saldo em Poder de Terceiros */
            IF  it-doc-fisico.tipo-nota = 7             /* Fat Consig */
            OR  it-doc-fisico.tipo-nota = 8 THEN DO:    /* Dev Consig */
                FIND saldo-terc
                    WHERE saldo-terc.cod-emitente = it-doc-fisico.cod-emitente
                      AND saldo-terc.serie-docto  = it-doc-fisico.serie-comp
                      AND saldo-terc.nro-docto    = it-doc-fisico.nro-comp
                      AND saldo-terc.nat-operacao = it-doc-fisico.nat-comp
                      AND saldo-terc.it-codigo    = it-doc-fisico.it-codigo
                      AND saldo-terc.cod-refer    = it-doc-fisico.cod-refer
                      AND saldo-terc.sequencia    = it-doc-fisico.seq-comp
                    EXCLUSIVE-LOCK NO-WAIT NO-ERROR.
                IF LOCKED saldo-terc THEN DO:
                    ASSIGN l-erro-tx = YES
                           c-erro-tx = "Saldo em poder de terceiros bloqueado por outro usuario!".
                    UNDO, LEAVE.
                END.
                IF AVAIL saldo-terc THEN
                    ASSIGN saldo-terc.dec-1 = saldo-terc.dec-1 - de-qtd-aux + it-doc-fisico.quant-conf
                           saldo-terc.dec-1 = IF saldo-terc.dec-1 < 0 THEN 0
                                              ELSE saldo-terc.dec-1.
                RELEASE saldo-terc NO-ERROR.
            END.

            RELEASE it-doc-fisico NO-ERROR.
        END.

        IF l-erro-tx THEN DO:
            jsonOutput = NEW JsonObject().
            jsonOutput:ADD('detailedMessage',   c-erro-tx).
            jsonOutput:ADD('code',              '17006').
            jsonOutput:ADD('message',           c-erro-tx).
            jsonOutput:ADD('type',              'ERROR').
            RETURN "OK".
        END.

        FIND FIRST bf-it-chk
            WHERE bf-it-chk.serie-docto  = c-serie-docto
              AND bf-it-chk.nro-docto    = c-nro-docto
              AND bf-it-chk.cod-emitente = i-cod-emit
              AND bf-it-chk.tipo-nota    = i-tp-nota
              AND bf-it-chk.sequencia    = i-sequencia
            NO-LOCK NO-ERROR.
        IF NOT AVAIL bf-it-chk OR bf-it-chk.quant-conf <> de-qtd-esperada THEN DO:
            jsonOutput = NEW JsonObject().
            jsonOutput:ADD('detailedMessage',   'Falha ao confirmar gravacao do rateio/quantidade conferida no banco de dados!').
            jsonOutput:ADD('code',              '17006').
            jsonOutput:ADD('message',           'Falha ao confirmar gravacao do rateio/quantidade conferida no banco de dados!').
            jsonOutput:ADD('type',              'ERROR').
            RETURN "OK".
        END.

        jsonOutput = NEW JsonObject().
        jsonOutput:ADD('detailedMessage',   'Processo realizado com sucesso!').
        jsonOutput:ADD('code',              '0').
        jsonOutput:ADD('message',           'Quantidade atualizada com sucesso no Datasul!').
        jsonOutput:ADD('quantConf',         IF AVAIL bf-it-chk THEN bf-it-chk.quant-conf ELSE de-qtd-esperada).
        jsonOutput:ADD('type',              'OK').

        RETURN "OK".

        CATCH erro AS Progress.Lang.Error:
            //RUN setErrorResponse(erro:GetMessage(1), OUTPUT jsonOutput).
            jsonOutput = NEW JsonObject().
            jsonOutput:ADD('detailedMessage',   erro:GetMessage(1)).
            jsonOutput:ADD('code',              '17006').
            jsonOutput:ADD('message',           erro:GetMessage(1)).
            jsonOutput:ADD('type',              'ERROR').        
        END. 

END PROCEDURE.


procedure pi-aloca-ordem-cc:
    /**************************************************************
    **      Aloca / Desaloca Ordens de Compra
    **      Parametros.: 1 - Aloca / Desaloca
    **                   2 - Quantidade
    **                   3 - Rowid Prazo-Compra
    ***************************************************************/
    def input param l-aloca         as logical  no-undo.
    def input param de-quant-cc     as decimal  no-undo.
    def input param rw-prazo        as rowid    no-undo.
    
    def buffer pi-prazo-compra      for prazo-compra.    

    find pi-prazo-compra 
        where rowid(pi-prazo-compra) = rw-prazo exclusive-lock no-error.
        
    if  avail pi-prazo-compra then do:
        if  l-aloca then 
            assign pi-prazo-compra.dec-1 = pi-prazo-compra.dec-1 + de-quant-cc.
        else 
            assign pi-prazo-compra.dec-1 = pi-prazo-compra.dec-1 - de-quant-cc.
            
        if  pi-prazo-compra.dec-1 < 0 then 
            assign pi-prazo-compra.dec-1 = 0.        
    end.
    RELEASE PI-PRAZO-COMPRA NO-ERROR.        
end.

